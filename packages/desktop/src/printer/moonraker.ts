import {
  disconnectedMonitor as disconnectedFor,
  monitorLabel,
  parseCameraUrl,
  parsePrinterAddress,
  type CameraKind,
  type PrinterAddress,
  type PrinterMonitorState,
  type PrinterProtocol,
} from './types.js';

export type { CameraKind, PrinterAddress, PrinterMonitorState };
export { monitorLabel, parseCameraUrl, parsePrinterAddress };

export function disconnectedMonitor(detail: string, protocol: PrinterProtocol = 'moonraker'): PrinterMonitorState {
  return disconnectedFor(detail, protocol);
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
    cameraUrl: null,
    cameraNote: null,
  };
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

/** Default Moonraker webcam path used by Mainsail and Fluidd. */
export function moonrakerCameraUrl(address: PrinterAddress): string {
  const host = address.host.includes(':') && !address.host.startsWith('[') ? `[${address.host}]` : address.host;
  return `http://${host}/webcam/?action=stream`;
}
