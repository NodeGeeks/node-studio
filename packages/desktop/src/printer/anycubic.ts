import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import mqtt, { type MqttClient } from 'mqtt';
import {
  connectedMonitor,
  disconnectedMonitor,
  progressFraction,
  record,
  refusedJob,
  safePrintName,
  textField,
  type PrintControl,
  type PrintJobResult,
  type PrinterAddress,
  type PrinterMonitorState,
} from './types.js';

const protocol = 'anycubic' as const;

interface AnycubicSession {
  host: string;
  client: MqttClient;
  modelId: string;
  deviceId: string;
  info: Record<string, unknown> | null;
  uploadUrl: string | null;
  cameraUrl: string | null;
}

let session: AnycubicSession | null = null;

function md5(value: string): string {
  return createHash('md5').update(value).digest('hex');
}

function nonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = randomBytes(6);
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join('');
}

function clientDid(): string {
  return randomBytes(16).toString('hex').toUpperCase();
}

export function parseAnycubicInfo(body: unknown): { ok: true; token: string; ctrlInfoUrl: string; modelId: string } | { ok: false; detail: string } {
  const root = record(body);
  if (!root) return { ok: false, detail: 'Disconnected. The printer did not return an Anycubic info document.' };
  if (root['ctrlType'] === 'cloud') return { ok: false, detail: 'Disconnected. Turn on LAN Mode on the printer. Cloud mode does not hand out a local session.' };
  const token = textField(root['token']);
  const ctrlInfoUrl = textField(root['ctrlInfoUrl']);
  const modelId = typeof root['modelId'] === 'number' ? String(root['modelId']) : textField(root['modelId']);
  if (!token || token.length < 32 || !ctrlInfoUrl || !modelId) {
    return { ok: false, detail: 'Disconnected. This Anycubic printer does not speak the LAN Mode handshake. Kobra 2 and earlier are not connected.' };
  }
  return { ok: true, token, ctrlInfoUrl, modelId };
}

export function decryptBrokerInfo(token: string, info: string, ivToken: string): Record<string, unknown> | null {
  const key = Buffer.from(token.slice(16, 32), 'ascii');
  const iv = Buffer.alloc(16);
  Buffer.from(ivToken, 'ascii').copy(iv, 0, 0, 16);
  try {
    const decipher = createCipheriv('aes-128-cbc', key, iv);
    const plain = Buffer.concat([decipher.update(Buffer.from(info, 'base64')), decipher.final()]).toString('utf8');
    return record(JSON.parse(plain) as unknown);
  } catch {
    return null;
  }
}

function signedCtrlUrl(ctrlInfoUrl: string, token: string): string {
  const ts = Date.now();
  const nextNonce = nonce();
  const keyed = md5(token.slice(0, 16));
  const sign = md5(`${keyed}${ts}${nextNonce}`);
  const url = new URL(ctrlInfoUrl);
  url.searchParams.set('ts', String(ts));
  url.searchParams.set('nonce', nextNonce);
  url.searchParams.set('sign', sign);
  url.searchParams.set('did', clientDid());
  return url.toString();
}

async function readInfo(address: PrinterAddress, fetchImpl: typeof fetch): Promise<unknown> {
  const response = await fetchImpl(`http://${address.host}:${address.port || 18910}/info`);
  const text = await response.text();
  return JSON.parse(text) as unknown;
}

function topic(sessionState: AnycubicSession, kind: string): string {
  return `anycubic/anycubicCloud/v1/web/printer/${sessionState.modelId}/${sessionState.deviceId}/${kind}`;
}

function publish(sessionState: AnycubicSession, kind: string, payload: Record<string, unknown>): void {
  sessionState.client.publish(topic(sessionState, kind), JSON.stringify(payload));
}

async function openSession(address: PrinterAddress, fetchImpl: typeof fetch): Promise<AnycubicSession> {
  if (session && session.host === address.host && session.client.connected) return session;
  await closeAnycubic();
  const info = parseAnycubicInfo(await readInfo(address, fetchImpl));
  if (!info.ok) throw new Error(info.detail);
  const signed = await fetchImpl(signedCtrlUrl(info.ctrlInfoUrl, info.token), { method: 'POST' });
  const body = record(await signed.json());
  const data = record(body?.['data']);
  const blob = textField(data?.['info']);
  const ivToken = textField(data?.['token']);
  if (body?.['code'] !== 200 || !blob || !ivToken) throw new Error('Disconnected. The printer refused the LAN handshake.');
  const broker = decryptBrokerInfo(info.token, blob, ivToken);
  const brokerUrl = textField(broker?.['broker']);
  const username = textField(broker?.['username']);
  const password = textField(broker?.['password']);
  const deviceId = textField(broker?.['deviceId']);
  if (!brokerUrl || !username || !password || !deviceId) throw new Error('Disconnected. The printer did not return broker credentials.');
  const client = mqtt.connect(brokerUrl, {
    username,
    password,
    clientId: `nodestudio-${randomBytes(6).toString('hex')}`,
    protocolVersion: 4,
    rejectUnauthorized: false,
    connectTimeout: 8_000,
    reconnectPeriod: 0,
  });
  const next: AnycubicSession = {
    host: address.host,
    client,
    modelId: info.modelId,
    deviceId,
    info: null,
    uploadUrl: null,
    cameraUrl: null,
  };
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Disconnected. The printer MQTT broker did not answer.')), 8_000);
    client.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    client.once('error', () => {
      clearTimeout(timer);
      reject(new Error('Disconnected. The printer MQTT broker did not answer.'));
    });
  });
  client.subscribe(`anycubic/anycubicCloud/v1/printer/public/${info.modelId}/${deviceId}/#`);
  client.on('message', (_topic, payload) => {
    try {
      const message = record(JSON.parse(payload.toString('utf8')) as unknown);
      if (!message || message['type'] !== 'info') return;
      const dataBlock = record(message['data']);
      if (!dataBlock) return;
      next.info = dataBlock;
      const urls = record(dataBlock['urls']);
      next.uploadUrl = textField(urls?.['fileUploadurl']) ?? textField(dataBlock['fileUploadurl']);
      next.cameraUrl = textField(urls?.['rtspUrl']) ?? textField(dataBlock['rtspUrl']);
    } catch {
      // Ignore reports that are not JSON objects.
    }
  });
  publish(next, 'info', { type: 'info', action: 'query', data: {} });
  session = next;
  return next;
}

export async function closeAnycubic(): Promise<void> {
  if (!session) return;
  const current = session;
  session = null;
  await new Promise<void>((resolve) => {
    current.client.end(true, {}, () => resolve());
  });
}

export function parseAnycubicReport(info: Record<string, unknown>): PrinterMonitorState {
  const project = record(info['project']);
  const printerState = textField(info['state']) ?? 'free';
  const filename = textField(project?.['filename']);
  const jobState = textField(project?.['state']);
  const paused = project?.['pause'] === 1 || jobState === 'paused';
  let activity: PrinterMonitorState['activity'] = 'idle';
  if (paused) activity = 'paused';
  else if (jobState === 'printing' || jobState === 'preheating' || printerState === 'busy') activity = jobState === 'finished' ? 'complete' : 'printing';
  else if (jobState === 'finished') activity = 'complete';
  const progress = progressFraction(project?.['progress'], 'percent');
  const camera = textField(record(info['urls'])?.['rtspUrl']);
  return connectedMonitor(protocol, activity, filename ? `${jobState ?? printerState} · ${filename}` : printerState, {
    progress: activity === 'printing' || activity === 'paused' ? progress : null,
    filename,
    cameraNote: camera ? 'The Anycubic camera is HTTP-FLV. A frame is shown when the desktop process can read it.' : null,
  });
}

export async function readAnycubic(address: PrinterAddress, fetchImpl: typeof fetch): Promise<PrinterMonitorState> {
  try {
    const current = await openSession(address, fetchImpl);
    publish(current, 'info', { type: 'info', action: 'query', data: {} });
    const start = Date.now();
    while (!current.info && Date.now() - start < 4_000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!current.info) {
      await closeAnycubic();
      return disconnectedMonitor('Disconnected. The Anycubic printer did not report status.', protocol);
    }
    return parseAnycubicReport(current.info);
  } catch (error) {
    await closeAnycubic();
    const detail = error instanceof Error && error.message.startsWith('Disconnected.') ? error.message : 'Disconnected. The printer did not answer.';
    return disconnectedMonitor(detail, protocol);
  }
}

export function anycubicCameraUrl(): string | null {
  return session?.cameraUrl ?? null;
}

function multipartBody(filename: string, bytes: Uint8Array): { body: Buffer; contentType: string } {
  const boundary = '------------------------nodestudioanycubic';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="filename"\r\n\r\n${filename}\r\n--${boundary}\r\nContent-Disposition: form-data; name="gcode"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, Buffer.from(bytes), tail]), contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function uploadAndStartAnycubic(
  address: PrinterAddress,
  filename: string,
  gcode: string,
  fetchImpl: typeof fetch,
): Promise<PrintJobResult> {
  if (!gcode.trim()) return refusedJob('Disconnected. There is no FDM G-code to send.');
  const name = safePrintName(filename, filename.toLowerCase().endsWith('.3mf') ? 'gcode.3mf' : 'gcode');
  try {
    const current = await openSession(address, fetchImpl);
    if (!current.uploadUrl) {
      publish(current, 'info', { type: 'info', action: 'query', data: {} });
      const start = Date.now();
      while (!current.uploadUrl && Date.now() - start < 4_000) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!current.uploadUrl) return refusedJob('Disconnected. The printer did not give an upload URL. LAN Mode must be on.');
    const bytes = Buffer.from(gcode, 'utf8');
    const packed = multipartBody(name, bytes);
    const uploaded = await fetchImpl(current.uploadUrl, {
      method: 'POST',
      headers: {
        'content-type': packed.contentType,
        'X-File-Length': String(bytes.byteLength),
      },
      body: new Uint8Array(packed.body),
    });
    const result = record(await uploaded.json().catch(() => null));
    if (!uploaded.ok || result?.['code'] !== 200) {
      return refusedJob('Disconnected. The printer refused the upload.');
    }
    const stored = textField(record(result['data'])?.['gcode']) ?? name;
    const msgid = randomBytes(8).toString('hex');
    publish(current, 'print', {
      type: 'print',
      action: 'start',
      timestamp: Date.now(),
      msgid,
      data: {
        taskid: '-1',
        filename: stored,
        filepath: '/',
        filetype: 1,
        file_key: '',
        file_name: '',
        project_type: 1,
        task_settings: { ai_detect: 0, camera_timelapse: 0 },
        ams_settings: {
          use_ams: false,
          ams_box_mapping: [{ paint_index: 0, ams_index: 0, paint_color: [255, 255, 255], ams_color: [255, 255, 255], material_type: 'PLA' }],
        },
      },
    });
    publish(current, 'info', { type: 'info', action: 'query', data: {} });
    const startedAt = Date.now();
    while (Date.now() - startedAt < 8_000) {
      const project = record(current.info?.['project']);
      const jobState = textField(project?.['state']);
      if (jobState === 'printing' || jobState === 'preheating' || jobState === 'checking' || current.info?.['state'] === 'busy') {
        return { connection: 'connected', started: true, paused: false, filename: stored, detail: `Printing ${stored}.` };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      publish(current, 'info', { type: 'info', action: 'query', data: {} });
    }
    return refusedJob(`Uploaded ${stored}. The printer did not report a running print.`);
  } catch (error) {
    const detail = error instanceof Error && error.message.startsWith('Disconnected.') ? error.message : 'Disconnected. The printer did not answer.';
    return refusedJob(detail);
  }
}

export async function controlAnycubic(address: PrinterAddress, action: PrintControl, fetchImpl: typeof fetch): Promise<PrintJobResult> {
  try {
    const current = await openSession(address, fetchImpl);
    const project = record(current.info?.['project']);
    const task = project?.['task_id'] ?? project?.['taskid'] ?? '-1';
    publish(current, 'print', {
      type: 'print',
      action,
      timestamp: Date.now(),
      msgid: randomBytes(8).toString('hex'),
      data: { taskid: String(task) },
    });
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
