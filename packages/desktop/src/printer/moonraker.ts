export interface PrinterAddress {
  host: string;
  port: number;
}

export interface PrinterMonitorState {
  protocol: 'moonraker';
  connection: 'connected' | 'disconnected';
  activity: 'idle' | 'printing' | 'paused' | 'complete' | 'error';
  /** Fraction from 0 to 1 when the protocol reports it. */
  progress: number | null;
  filename: string | null;
  detail: string;
}

export function disconnectedMonitor(detail: string): PrinterMonitorState {
  return {
    protocol: 'moonraker',
    connection: 'disconnected',
    activity: 'idle',
    progress: null,
    filename: null,
    detail,
  };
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

export function moonrakerQueryUrl(address: PrinterAddress): string {
  const host = address.host.includes(':') && !address.host.startsWith('[') ? `[${address.host}]` : address.host;
  return `http://${host}:${address.port}/printer/objects/query?print_stats&display_status&virtual_sdcard`;
}

function progressOf(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function activityOf(state: string): PrinterMonitorState['activity'] {
  if (state === 'printing') return 'printing';
  if (state === 'paused') return 'paused';
  if (state === 'complete') return 'complete';
  if (state === 'error') return 'error';
  if (state === 'cancelled') return 'idle';
  if (state === 'standby') return 'idle';
  return 'idle';
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/**
 * Moonraker `printer/objects/query` body for print_stats, display_status, and virtual_sdcard.
 * A JSON error, or anything that is not that result, is a disconnected printer.
 */
export function parseMoonrakerStatus(body: unknown): PrinterMonitorState {
  const root = record(body);
  if (!root) return disconnectedMonitor('Moonraker did not return a status object.');
  const error = record(root['error']);
  if (error) {
    const message = typeof error['message'] === 'string' && error['message'].trim() ? error['message'].trim() : 'Moonraker reported an error.';
    return disconnectedMonitor(message);
  }
  const status = record(record(root['result'])?.['status']);
  const stats = record(status?.['print_stats']);
  if (!status || !stats) return disconnectedMonitor('Moonraker did not return print_stats.');
  const virtualSd = record(status['virtual_sdcard']);
  const display = record(status['display_status']);
  const progress = progressOf(virtualSd?.['progress']) ?? progressOf(display?.['progress']);
  const filename = typeof stats['filename'] === 'string' && stats['filename'].trim() ? stats['filename'].trim() : null;
  const rawState = typeof stats['state'] === 'string' ? stats['state'] : 'standby';
  const activity = activityOf(rawState);
  return {
    protocol: 'moonraker',
    connection: 'connected',
    activity,
    progress,
    filename,
    detail: filename ? `${rawState} · ${filename}` : rawState,
  };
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

export async function readMoonraker(
  address: PrinterAddress,
  fetchImpl: typeof fetch,
  timeoutMs = 4_000,
): Promise<PrinterMonitorState> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(moonrakerQueryUrl(address), { signal: controller.signal });
    const text = await response.text();
    if (!response.ok && !text.trim().startsWith('{')) {
      return disconnectedMonitor(`Disconnected. Moonraker returned ${response.status}.`);
    }
    try {
      return parseMoonrakerStatus(JSON.parse(text) as unknown);
    } catch {
      return disconnectedMonitor('Disconnected. Moonraker did not return JSON.');
    }
  } catch {
    return disconnectedMonitor('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}
