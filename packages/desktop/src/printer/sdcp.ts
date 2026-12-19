import { createSocket } from 'node:dgram';
import { randomUUID } from 'node:crypto';
import {
  connectedMonitor,
  disconnectedMonitor,
  progressFraction,
  record,
  refusedJob,
  textField,
  type DiscoveredPrinter,
  type PrintJobResult,
  type PrinterAddress,
  type PrinterMonitorState,
} from './types.js';

const protocol = 'sdcp' as const;

export const sdcpUploadNote =
  'ChiTu printers read a ChiTu slice such as CTB or GOO. NodeStudio writes a Prusa SL1 archive, which those printers do not accept, so resin is not uploaded.';

interface SdcpSession {
  host: string;
  socket: WebSocket;
  mainboardId: string;
  brandId: string;
  status: Record<string, unknown> | null;
  attributes: Record<string, unknown> | null;
  videoUrl: string | null;
}

let session: SdcpSession | null = null;

function machineStatus(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) {
    const printing = value.find((item) => item === 1);
    if (printing === 1) return 1;
    const first = value.find((item) => typeof item === 'number');
    return typeof first === 'number' ? first : null;
  }
  return null;
}

export function parseSdcpStatus(statusBody: unknown, attributesBody?: unknown): PrinterMonitorState {
  const root = record(statusBody);
  const status = record(root?.['Status']) ?? root;
  if (!status) return disconnectedMonitor('Disconnected. SDCP did not return status.', protocol);
  const current = machineStatus(status['CurrentStatus']);
  if (current === null) return disconnectedMonitor('Disconnected. SDCP did not return a machine status.', protocol);
  const printInfo = record(status['PrintInfo']);
  const printStatus = typeof printInfo?.['Status'] === 'number' ? printInfo['Status'] : 0;
  const filename = textField(printInfo?.['Filename']);
  const currentLayer = typeof printInfo?.['CurrentLayer'] === 'number' ? printInfo['CurrentLayer'] : null;
  const totalLayer = typeof printInfo?.['TotalLayer'] === 'number' ? printInfo['TotalLayer'] : null;
  const progress =
    currentLayer !== null && totalLayer !== null && totalLayer > 0 ? progressFraction(currentLayer / totalLayer, 'unit') : null;
  let activity: PrinterMonitorState['activity'] = 'idle';
  if (printStatus === 6 || printStatus === 5) activity = 'paused';
  else if (current === 1 || (printStatus >= 1 && printStatus <= 4)) activity = 'printing';
  else if (printStatus === 9) activity = 'complete';
  else if (typeof printInfo?.['ErrorNumber'] === 'number' && printInfo['ErrorNumber'] !== 0 && current === 1) activity = 'error';
  const attributes = record(record(attributesBody)?.['Attributes']) ?? record(attributesBody);
  const cameraOn = attributes?.['CameraStatus'] === 1;
  const capabilities = Array.isArray(attributes?.['Capabilities']) ? attributes['Capabilities'] : [];
  const video = cameraOn || capabilities.includes('VIDEO_STREAM');
  const name = textField(attributes?.['Name']) ?? textField(attributes?.['MachineName']);
  const detail = filename ? `${activity} · ${filename}` : name ? `${activity} · ${name}` : activity;
  return connectedMonitor(protocol, activity, detail, {
    progress: activity === 'printing' || activity === 'paused' ? progress : null,
    filename,
    cameraNote: video ? 'The printer camera is RTSP. A frame is shown when the desktop process can read it.' : null,
  });
}

export function parseSdcpDiscovery(body: unknown, host: string): DiscoveredPrinter | null {
  const root = record(body);
  const data = record(root?.['Data']);
  if (!data) return null;
  const ip = textField(data['MainboardIP']) ?? host;
  const mainboardId = textField(data['MainboardID']);
  if (!mainboardId) return null;
  return {
    protocol: 'sdcp',
    host: ip,
    name: textField(data['Name']) ?? 'ChiTu printer',
    model: textField(data['MachineName']) ?? '',
    serial: '',
    mainboardId,
  };
}

export async function discoverSdcp(timeoutMs = 2_000): Promise<DiscoveredPrinter[]> {
  return new Promise((resolve) => {
    const found = new Map<string, DiscoveredPrinter>();
    const socket = createSocket('udp4');
    const finish = (): void => {
      socket.close();
      resolve([...found.values()]);
    };
    const timer = setTimeout(finish, timeoutMs);
    socket.on('error', () => {
      clearTimeout(timer);
      finish();
    });
    socket.on('message', (message, remote) => {
      try {
        const parsed = parseSdcpDiscovery(JSON.parse(message.toString('utf8')) as unknown, remote.address);
        if (parsed) found.set(parsed.mainboardId, parsed);
      } catch {
        // Ignore datagrams that are not SDCP discovery replies.
      }
    });
    socket.bind(() => {
      socket.setBroadcast(true);
      socket.send(Buffer.from('M99999'), 3000, '255.255.255.255');
    });
  });
}

function requestMessage(sessionState: SdcpSession, cmd: number, data: Record<string, unknown>): string {
  return JSON.stringify({
    Id: sessionState.brandId,
    Data: {
      Cmd: cmd,
      Data: data,
      RequestID: randomUUID().replace(/-/g, '').slice(0, 16),
      MainboardID: sessionState.mainboardId,
      TimeStamp: Math.floor(Date.now() / 1000),
      From: 0,
    },
    Topic: `sdcp/request/${sessionState.mainboardId}`,
  });
}

function applyMessage(sessionState: SdcpSession, raw: string): void {
  if (raw === 'pong') return;
  let body: unknown;
  try {
    body = JSON.parse(raw) as unknown;
  } catch {
    return;
  }
  const root = record(body);
  if (!root) return;
  const topic = textField(root['Topic']) ?? '';
  const mainboardId = textField(root['MainboardID']) ?? textField(record(root['Status'])?.['MainboardID']);
  if (mainboardId) sessionState.mainboardId = mainboardId;
  const brand = textField(root['Id']);
  if (brand) sessionState.brandId = brand;
  if (topic.includes('/status/') || root['Status']) sessionState.status = root;
  if (topic.includes('/attributes/') || root['Attributes']) sessionState.attributes = root;
  const data = record(record(root['Data'])?.['Data']);
  const video = textField(data?.['VideoUrl']);
  if (video) sessionState.videoUrl = video;
}

async function openSession(address: PrinterAddress): Promise<SdcpSession> {
  if (session && session.host === address.host && session.socket.readyState === WebSocket.OPEN) return session;
  await closeSdcp();
  const url = `ws://${address.host.includes(':') ? `[${address.host}]` : address.host}:${address.port || 3030}/websocket`;
  const socket = new WebSocket(url);
  const opened = await new Promise<SdcpSession>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('timeout'));
    }, 4_000);
    socket.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        host: address.host,
        socket,
        mainboardId: '',
        brandId: randomUUID(),
        status: null,
        attributes: null,
        videoUrl: null,
      });
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('socket'));
    });
  });
  opened.socket.addEventListener('message', (event) => {
    if (typeof event.data === 'string') applyMessage(opened, event.data);
  });
  session = opened;
  return opened;
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return predicate();
}

export async function closeSdcp(): Promise<void> {
  if (!session) return;
  const current = session;
  session = null;
  try {
    current.socket.close();
  } catch {
    // The socket is already closed.
  }
}

export async function readSdcp(address: PrinterAddress): Promise<PrinterMonitorState> {
  try {
    const current = await openSession(address);
    current.socket.send('ping');
    await waitFor(() => current.mainboardId.length > 0 || current.status !== null, 2_000);
    if (current.mainboardId) {
      current.socket.send(requestMessage(current, 0, {}));
      current.socket.send(requestMessage(current, 1, {}));
    }
    const ready = await waitFor(() => current.status !== null, 3_000);
    if (!ready || !current.status) {
      await closeSdcp();
      return disconnectedMonitor('Disconnected. The SDCP printer did not report status.', protocol);
    }
    const state = parseSdcpStatus(current.status, current.attributes);
    if (state.connection === 'connected' && state.cameraNote) {
      current.socket.send(requestMessage(current, 386, { Enable: 1 }));
      await waitFor(() => current.videoUrl !== null, 1_000);
    }
    return state;
  } catch {
    await closeSdcp();
    return disconnectedMonitor('Disconnected. The printer did not answer.', protocol);
  }
}

export function sdcpVideoUrl(): string | null {
  return session?.videoUrl ?? null;
}

/** SDCP can pause and resume a job already on the printer. It does not receive an SL1 archive. */
export async function refuseSdcpUpload(): Promise<PrintJobResult> {
  return refusedJob(`Disconnected. ${sdcpUploadNote}`);
}

export async function controlSdcp(address: PrinterAddress, action: 'pause' | 'resume'): Promise<PrintJobResult> {
  try {
    const current = await openSession(address);
    if (!current.mainboardId) return refusedJob('Disconnected. The SDCP printer did not identify itself.');
    current.socket.send(requestMessage(current, action === 'pause' ? 129 : 131, {}));
    return {
      connection: 'connected',
      started: false,
      paused: action === 'pause',
      filename: null,
      detail: action === 'pause' ? 'Pause sent.' : 'Resume sent.',
    };
  } catch {
    return refusedJob('Disconnected. The printer did not answer.');
  }
}
