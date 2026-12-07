import { moonrakerQueryUrl, type PrinterAddress } from './moonraker.js';

export interface PrintJobResult {
  connection: 'connected' | 'disconnected';
  /** True only when Moonraker accepted print/start. */
  started: boolean;
  paused: boolean;
  filename: string | null;
  detail: string;
}

export type PrintControl = 'pause' | 'resume';

const gcodeByteLimit = 8_000_000;

function hostOf(address: PrinterAddress): string {
  return address.host.includes(':') && !address.host.startsWith('[') ? `[${address.host}]` : address.host;
}

function origin(address: PrinterAddress): string {
  return `http://${hostOf(address)}:${address.port}`;
}

export function moonrakerUploadUrl(address: PrinterAddress): string {
  return `${origin(address)}/server/files/upload`;
}

export function moonrakerPrintUrl(address: PrinterAddress, action: 'start' | PrintControl): string {
  return `${origin(address)}/printer/print/${action}`;
}

/** A file name Moonraker can store under gcodes, with no directory. */
export function safeGcodeName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? 'part';
  const cleaned = base.replace(/\.gcode$/i, '').replace(/[^A-Za-z0-9._ -]/g, '').trim();
  const stem = (cleaned || 'part').slice(0, 80);
  return `${stem}.gcode`;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

/** Moonraker JSON for an upload or a print command. An error object is not success. */
export function parseMoonrakerAction(body: unknown): { ok: true; filename: string | null; detail: string } | { ok: false; detail: string } {
  const root = record(body);
  if (!root) return { ok: false, detail: 'Moonraker did not return a result.' };
  const error = record(root['error']);
  if (error) {
    const message = typeof error['message'] === 'string' && error['message'].trim() ? error['message'].trim() : 'Moonraker refused the command.';
    return { ok: false, detail: message };
  }
  const result = root['result'];
  if (result === 'ok') return { ok: true, filename: null, detail: 'ok' };
  const item = record(record(result)?.['item']);
  const path = typeof item?.['path'] === 'string' ? item['path'].trim() : '';
  if (path) {
    const filename = path.split('/').pop() || path;
    return { ok: true, filename, detail: filename };
  }
  return { ok: false, detail: 'Moonraker did not accept the command.' };
}

function disconnected(detail: string): PrintJobResult {
  return { connection: 'disconnected', started: false, paused: false, filename: null, detail };
}

async function readAction(response: Response): Promise<{ ok: true; filename: string | null; detail: string } | { ok: false; detail: string }> {
  const text = await response.text();
  if (!text.trim()) return { ok: false, detail: `Moonraker returned ${response.status}.` };
  try {
    return parseMoonrakerAction(JSON.parse(text) as unknown);
  } catch {
    return { ok: false, detail: 'Moonraker did not return JSON.' };
  }
}

/**
 * Upload FDM G-code and start it. A failed upload or a refused start does not report a running print.
 */
export async function uploadAndStartPrint(
  address: PrinterAddress,
  filename: string,
  gcode: string,
  fetchImpl: typeof fetch,
  timeoutMs = 20_000,
): Promise<PrintJobResult> {
  if (!gcode.trim() || gcode.length > gcodeByteLimit) {
    return disconnected('Disconnected. There is no FDM G-code to send.');
  }
  const name = safeGcodeName(filename);
  const form = new FormData();
  form.set('root', 'gcodes');
  form.set('file', new Blob([gcode], { type: 'text/plain' }), name);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const uploaded = await fetchImpl(moonrakerUploadUrl(address), { method: 'POST', body: form, signal: controller.signal });
    const stored = await readAction(uploaded);
    if (!stored.ok) return disconnected(stored.detail);
    const storedName = stored.filename ?? name;
    const started = await fetchImpl(moonrakerPrintUrl(address, 'start'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filename: storedName }),
      signal: controller.signal,
    });
    const start = await readAction(started);
    if (!start.ok) {
      return disconnected(`Uploaded ${storedName}. The print did not start. ${start.detail}`);
    }
    return {
      connection: 'connected',
      started: true,
      paused: false,
      filename: storedName,
      detail: `Printing ${storedName}.`,
    };
  } catch {
    return disconnected('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}

/** Pause or resume the active Moonraker print. A refusal stays disconnected and not paused. */
export async function controlPrint(
  address: PrinterAddress,
  action: PrintControl,
  fetchImpl: typeof fetch,
  timeoutMs = 8_000,
): Promise<PrintJobResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(moonrakerPrintUrl(address, action), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    });
    const parsed = await readAction(response);
    if (!parsed.ok) return disconnected(parsed.detail);
    const paused = action === 'pause';
    return {
      connection: 'connected',
      started: false,
      paused,
      filename: null,
      detail: paused ? 'Paused.' : 'Printing.',
    };
  } catch {
    return disconnected('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}

/** Kept so a status poll and a print command share the same host rules. */
export function printerStatusUrl(address: PrinterAddress): string {
  return moonrakerQueryUrl(address);
}
