import { digestFetch } from './digest.js';
import {
  connectedMonitor,
  disconnectedMonitor,
  httpOrigin,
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

const protocol = 'prusalink' as const;

export interface PrusaLinkAuth {
  username: string;
  password: string;
}

function activityOf(state: string): PrinterMonitorState['activity'] {
  if (state === 'PRINTING' || state === 'BUSY') return state === 'PRINTING' ? 'printing' : 'idle';
  if (state === 'PAUSED') return 'paused';
  if (state === 'FINISHED') return 'complete';
  if (state === 'ERROR' || state === 'ATTENTION') return 'error';
  return 'idle';
}

export function parsePrusaLinkStatus(body: unknown): PrinterMonitorState {
  const root = record(body);
  const printer = record(root?.['printer']);
  const state = textField(printer?.['state']);
  if (!root || !printer || !state) return disconnectedMonitor('Disconnected. PrusaLink did not return printer status.', protocol);
  const job = record(root['job']);
  const progress = progressFraction(job?.['progress'], 'percent');
  const filename = textField(job?.['display_name']) ?? textField(record(job?.['file'])?.['display_name']) ?? textField(record(job?.['file'])?.['name']);
  const activity = activityOf(state);
  const camera = record(root['camera']);
  const cameraOn = printer['active_camera'] === true || camera !== null;
  return connectedMonitor(protocol, activity, filename ? `${state} · ${filename}` : state, {
    progress: activity === 'printing' || activity === 'paused' ? progress : progress,
    filename,
    cameraNote: cameraOn ? null : null,
  });
}

async function prusaFetch(
  address: PrinterAddress,
  path: string,
  init: RequestInit,
  auth: PrusaLinkAuth,
  fetchImpl: typeof fetch,
): Promise<Response> {
  return digestFetch(`${httpOrigin(address)}${path}`, init, auth.username || 'maker', auth.password, fetchImpl);
}

export async function readPrusaLink(
  address: PrinterAddress,
  auth: PrusaLinkAuth,
  fetchImpl: typeof fetch,
  timeoutMs = 4_000,
): Promise<PrinterMonitorState> {
  if (!auth.password) return disconnectedMonitor('Disconnected. Enter the PrusaLink password.', protocol);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await prusaFetch(address, '/api/v1/status', { signal: controller.signal }, auth, fetchImpl);
    if (response.status === 401) return disconnectedMonitor('Disconnected. PrusaLink rejected the login.', protocol);
    const text = await response.text();
    if (!response.ok) return disconnectedMonitor(`Disconnected. PrusaLink returned ${response.status}.`, protocol);
    try {
      const state = parsePrusaLinkStatus(JSON.parse(text) as unknown);
      if (state.connection === 'disconnected') return state;
      const camera = await prusaCameraUrl(address, auth, fetchImpl, controller.signal);
      return { ...state, cameraUrl: camera.url, cameraNote: camera.note };
    } catch {
      return disconnectedMonitor('Disconnected. PrusaLink did not return JSON.', protocol);
    }
  } catch {
    return disconnectedMonitor('Disconnected. The printer did not answer.', protocol);
  } finally {
    clearTimeout(timer);
  }
}

async function prusaCameraUrl(
  address: PrinterAddress,
  auth: PrusaLinkAuth,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<{ url: string | null; note: string | null }> {
  try {
    const response = await prusaFetch(address, '/api/v1/cameras', { signal }, auth, fetchImpl);
    if (!response.ok) return { url: null, note: null };
    const body = (await response.json()) as unknown;
    const cameras = Array.isArray(body) ? body : [];
    if (cameras.length === 0) return { url: null, note: null };
    return {
      url: null,
      note: 'PrusaLink camera snapshots need the printer login. The snapshot is fetched in the desktop process.',
    };
  } catch {
    return { url: null, note: null };
  }
}

/** Snapshot bytes from PrusaLink, or null when the printer has no camera. */
export async function readPrusaLinkSnapshot(
  address: PrinterAddress,
  auth: PrusaLinkAuth,
  fetchImpl: typeof fetch,
  timeoutMs = 4_000,
): Promise<{ mime: string; bytes: Uint8Array } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await prusaFetch(address, '/api/v1/cameras/snap', { signal: controller.signal }, auth, fetchImpl);
    if (!response.ok) return null;
    const mime = response.headers.get('content-type') ?? 'image/png';
    if (!mime.startsWith('image/')) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) return null;
    return { mime, bytes };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function storagePath(address: PrinterAddress, auth: PrusaLinkAuth, fetchImpl: typeof fetch, signal: AbortSignal): Promise<string> {
  const response = await prusaFetch(address, '/api/v1/storage', { signal }, auth, fetchImpl);
  if (!response.ok) return 'usb';
  const body = record(await response.json());
  const list = Array.isArray(body?.['storage_list']) ? body['storage_list'] : [];
  for (const item of list) {
    const storage = record(item);
    const path = textField(storage?.['path']);
    if (storage?.['available'] === false || !path) continue;
    return path.replace(/^\//, '') || 'usb';
  }
  return 'usb';
}

async function currentJobId(
  address: PrinterAddress,
  auth: PrusaLinkAuth,
  fetchImpl: typeof fetch,
  signal: AbortSignal,
): Promise<number | null> {
  const response = await prusaFetch(address, '/api/v1/job', { signal }, auth, fetchImpl);
  if (response.status === 204 || !response.ok) return null;
  const job = record(await response.json());
  return typeof job?.['id'] === 'number' ? job['id'] : null;
}

/**
 * Upload an SL1 archive or FDM G-code and start it.
 * A refused upload or start does not report a running print.
 */
export async function uploadAndStartPrusaLink(
  address: PrinterAddress,
  auth: PrusaLinkAuth,
  filename: string,
  bytes: Uint8Array,
  fetchImpl: typeof fetch,
  timeoutMs = 60_000,
): Promise<PrintJobResult> {
  if (!auth.password) return refusedJob('Disconnected. Enter the PrusaLink password.');
  if (bytes.byteLength === 0) return refusedJob('Disconnected. There is no print file to send.');
  const extension = filename.toLowerCase().endsWith('.sl1s') ? 'sl1s' : filename.toLowerCase().endsWith('.sl1') ? 'sl1' : 'gcode';
  const name = safePrintName(filename, extension);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const storage = await storagePath(address, auth, fetchImpl, controller.signal);
    const uploaded = await prusaFetch(
      address,
      `/api/v1/files/${storage}/${encodeURIComponent(name)}`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(bytes.byteLength),
          overwrite: '?1',
          'print-after-upload': '?1',
        },
        body: new Blob([bytes.slice()]),
        signal: controller.signal,
      },
      auth,
      fetchImpl,
    );
    if (uploaded.status === 401) return refusedJob('Disconnected. PrusaLink rejected the login.');
    if (uploaded.status !== 201 && uploaded.status !== 200 && uploaded.status !== 204) {
      return refusedJob(`Disconnected. PrusaLink refused the upload (${uploaded.status}).`);
    }
    const started = await prusaFetch(
      address,
      `/api/v1/files/${storage}/${encodeURIComponent(name)}`,
      { method: 'POST', signal: controller.signal },
      auth,
      fetchImpl,
    );
    if (started.status === 409) {
      const status = await readPrusaLink(address, auth, fetchImpl);
      if (status.activity === 'printing' || status.activity === 'paused') {
        return { connection: 'connected', started: true, paused: status.activity === 'paused', filename: name, detail: `Printing ${name}.` };
      }
    }
    if (started.status !== 204 && started.status !== 200 && started.status !== 201) {
      return refusedJob(`Uploaded ${name}. The print did not start. PrusaLink returned ${started.status}.`);
    }
    return { connection: 'connected', started: true, paused: false, filename: name, detail: `Printing ${name}.` };
  } catch {
    return refusedJob('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}

export async function controlPrusaLink(
  address: PrinterAddress,
  auth: PrusaLinkAuth,
  action: PrintControl,
  fetchImpl: typeof fetch,
  timeoutMs = 8_000,
): Promise<PrintJobResult> {
  if (!auth.password) return refusedJob('Disconnected. Enter the PrusaLink password.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const id = await currentJobId(address, auth, fetchImpl, controller.signal);
    if (id === null) return refusedJob('Disconnected. PrusaLink has no job to control.');
    const response = await prusaFetch(
      address,
      `/api/v1/job/${id}/${action}`,
      { method: 'PUT', signal: controller.signal },
      auth,
      fetchImpl,
    );
    if (response.status !== 204 && response.status !== 200) {
      return refusedJob(`Disconnected. PrusaLink refused ${action} (${response.status}).`);
    }
    const paused = action === 'pause';
    return { connection: 'connected', started: false, paused, filename: null, detail: paused ? 'Paused.' : 'Printing.' };
  } catch {
    return refusedJob('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}
