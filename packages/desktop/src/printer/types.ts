export const printerProtocols = [
  'moonraker',
  'prusalink',
  'octoprint',
  'bambu',
  'sdcp',
  'anycubic',
] as const;

export type PrinterProtocol = (typeof printerProtocols)[number];

export interface PrinterAddress {
  host: string;
  port: number;
}

export interface PrinterMonitorState {
  protocol: PrinterProtocol;
  connection: 'connected' | 'disconnected';
  activity: 'idle' | 'printing' | 'paused' | 'complete' | 'error';
  /** Fraction from 0 to 1 when the protocol reports it. */
  progress: number | null;
  filename: string | null;
  detail: string;
  /** HTTP stream or snapshot the camera view can show. */
  cameraUrl: string | null;
  /** Set when a camera exists but this window cannot show that stream. */
  cameraNote: string | null;
}

export interface PrintJobResult {
  connection: 'connected' | 'disconnected';
  /** True only when the printer accepted the start. */
  started: boolean;
  paused: boolean;
  filename: string | null;
  detail: string;
}

export type PrintControl = 'pause' | 'resume';

export interface PrinterTarget {
  protocol: PrinterProtocol;
  host: string;
  port: number;
  /** OctoPrint API key, PrusaLink password, Bambu access code, or unused. */
  apiKey: string;
  /** PrusaLink username. Other protocols leave this empty. */
  username: string;
  /** Bambu serial number. Other protocols leave this empty. */
  serial: string;
}

export interface DiscoveredPrinter {
  protocol: 'sdcp' | 'bambu';
  host: string;
  name: string;
  model: string;
  serial: string;
  mainboardId: string;
}

export function isPrinterProtocol(value: unknown): value is PrinterProtocol {
  return typeof value === 'string' && (printerProtocols as readonly string[]).includes(value);
}

export function defaultPort(protocol: PrinterProtocol): number {
  if (protocol === 'moonraker') return 7125;
  if (protocol === 'octoprint') return 80;
  if (protocol === 'prusalink') return 80;
  if (protocol === 'bambu') return 8883;
  if (protocol === 'sdcp') return 3030;
  return 18910;
}

export function protocolLabel(protocol: PrinterProtocol): string {
  if (protocol === 'moonraker') return 'Moonraker';
  if (protocol === 'prusalink') return 'PrusaLink';
  if (protocol === 'octoprint') return 'OctoPrint';
  if (protocol === 'bambu') return 'Bambu LAN';
  if (protocol === 'sdcp') return 'ChiTu SDCP';
  return 'Anycubic LAN';
}

export function disconnectedMonitor(detail: string, protocol: PrinterProtocol = 'moonraker'): PrinterMonitorState {
  return {
    protocol,
    connection: 'disconnected',
    activity: 'idle',
    progress: null,
    filename: null,
    detail,
    cameraUrl: null,
    cameraNote: null,
  };
}

export function connectedMonitor(
  protocol: PrinterProtocol,
  activity: PrinterMonitorState['activity'],
  detail: string,
  extra?: { progress?: number | null; filename?: string | null; cameraUrl?: string | null; cameraNote?: string | null },
): PrinterMonitorState {
  return {
    protocol,
    connection: 'connected',
    activity,
    progress: extra?.progress ?? null,
    filename: extra?.filename ?? null,
    detail,
    cameraUrl: extra?.cameraUrl ?? null,
    cameraNote: extra?.cameraNote ?? null,
  };
}

export function refusedJob(detail: string): PrintJobResult {
  return { connection: 'disconnected', started: false, paused: false, filename: null, detail };
}

export function monitorLabel(state: PrinterMonitorState): string {
  if (state.connection === 'disconnected') return 'Disconnected';
  if (state.activity === 'printing' || state.activity === 'paused') {
    const percent = state.progress === null ? '' : ` ${Math.round(state.progress * 100)}%`;
    return state.activity === 'printing' ? `Printing${percent}` : `Paused${percent}`;
  }
  if (state.activity === 'complete') return 'Connected · complete';
  if (state.activity === 'error') return 'Connected · error';
  return 'Connected';
}

export function parsePrinterAddress(host: string, port: number): { ok: true; address: PrinterAddress } | { ok: false; message: string } {
  const trimmed = host.trim();
  if (!trimmed) return { ok: false, message: 'Enter the printer host.' };
  if (trimmed.length > 253 || /[\s/@\\]/.test(trimmed) || trimmed.includes('://')) {
    return { ok: false, message: 'Host must be a LAN name or IP, without a scheme or password.' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return { ok: false, message: 'Port must be from 1 to 65535.' };
  }
  return { ok: true, address: { host: trimmed, port } };
}

export function hostOf(address: PrinterAddress): string {
  return address.host.includes(':') && !address.host.startsWith('[') ? `[${address.host}]` : address.host;
}

export function httpOrigin(address: PrinterAddress): string {
  return `http://${hostOf(address)}:${address.port}`;
}

export function progressFraction(value: unknown, scale: 'unit' | 'percent'): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const unit = scale === 'percent' ? value / 100 : value;
  if (unit < 0) return 0;
  if (unit > 1) return 1;
  return unit;
}

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

export function textField(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export type CameraKind = 'mjpeg' | 'snapshot';

export function parseCameraUrl(value: string): { ok: true; url: string; kind: CameraKind } | { ok: false; message: string } {
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, message: 'Enter a camera URL.' };
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, message: 'Camera URL must be an http or https address.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, message: 'Camera URL must be http or https.' };
  }
  if (url.username || url.password) return { ok: false, message: 'Put the camera token in the path or query, not in the userinfo.' };
  const haystack = `${url.pathname}${url.search}`.toLowerCase();
  const mjpeg = /mjpeg|mjpg|action=stream|videostream/.test(haystack);
  return { ok: true, url: url.toString(), kind: mjpeg ? 'mjpeg' : 'snapshot' };
}

export function safePrintName(name: string, extension: string): string {
  const base = name.split(/[/\\]/).pop() ?? 'part';
  const stripped = base.replace(new RegExp(`\\.${extension}$`, 'i'), '').replace(/[^A-Za-z0-9._ -]/g, '').trim();
  const stem = (stripped || 'part').slice(0, 80);
  return `${stem}.${extension}`;
}
