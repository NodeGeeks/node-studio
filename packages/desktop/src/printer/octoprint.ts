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

const protocol = 'octoprint' as const;
const gcodeByteLimit = 8_000_000;

function headers(apiKey: string): HeadersInit {
  return { 'X-Api-Key': apiKey };
}

function activityOf(state: string): PrinterMonitorState['activity'] {
  const lower = state.toLowerCase();
  if (lower.includes('paus')) return 'paused';
  if (lower.includes('printing')) return 'printing';
  if (lower.includes('complet')) return 'complete';
  if (lower.includes('error')) return 'error';
  return 'idle';
}

export function parseOctoPrintJob(body: unknown): PrinterMonitorState {
  const root = record(body);
  const state = textField(root?.['state']);
  if (!root || !state) return disconnectedMonitor('Disconnected. OctoPrint did not return a job state.', protocol);
  if (/offline|closed or error|printer is offline/i.test(state)) {
    return disconnectedMonitor(`Disconnected. OctoPrint reports ${state}.`, protocol);
  }
  const job = record(root['job']);
  const file = record(job?.['file']);
  const filename = textField(file?.['display']) ?? textField(file?.['name']);
  const progress = progressFraction(record(root['progress'])?.['completion'], 'percent');
  const activity = activityOf(state);
  return connectedMonitor(protocol, activity, filename ? `${state} · ${filename}` : state, {
    progress: activity === 'printing' || activity === 'paused' ? progress : null,
    filename,
  });
}

export function octoprintCameraUrl(address: PrinterAddress): string {
  return `${httpOrigin(address)}/webcam/?action=stream`;
}

export async function readOctoPrint(
  address: PrinterAddress,
  apiKey: string,
  fetchImpl: typeof fetch,
  timeoutMs = 4_000,
): Promise<PrinterMonitorState> {
  if (!apiKey.trim()) return disconnectedMonitor('Disconnected. Enter the OctoPrint API key.', protocol);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${httpOrigin(address)}/api/job`, {
      headers: headers(apiKey.trim()),
      signal: controller.signal,
    });
    if (response.status === 403 || response.status === 401) {
      return disconnectedMonitor('Disconnected. OctoPrint rejected the API key.', protocol);
    }
    const text = await response.text();
    if (!response.ok) return disconnectedMonitor(`Disconnected. OctoPrint returned ${response.status}.`, protocol);
    try {
      const state = parseOctoPrintJob(JSON.parse(text) as unknown);
      if (state.connection === 'disconnected') return state;
      return { ...state, cameraUrl: octoprintCameraUrl(address) };
    } catch {
      return disconnectedMonitor('Disconnected. OctoPrint did not return JSON.', protocol);
    }
  } catch {
    return disconnectedMonitor('Disconnected. The printer did not answer.', protocol);
  } finally {
    clearTimeout(timer);
  }
}

export async function uploadAndStartOctoPrint(
  address: PrinterAddress,
  apiKey: string,
  filename: string,
  gcode: string,
  fetchImpl: typeof fetch,
  timeoutMs = 20_000,
): Promise<PrintJobResult> {
  if (!apiKey.trim()) return refusedJob('Disconnected. Enter the OctoPrint API key.');
  if (!gcode.trim() || gcode.length > gcodeByteLimit) return refusedJob('Disconnected. There is no FDM G-code to send.');
  const name = safePrintName(filename, 'gcode');
  const form = new FormData();
  form.set('file', new Blob([gcode], { type: 'text/plain' }), name);
  form.set('select', 'true');
  form.set('print', 'true');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${httpOrigin(address)}/api/files/local`, {
      method: 'POST',
      headers: headers(apiKey.trim()),
      body: form,
      signal: controller.signal,
    });
    if (response.status === 403 || response.status === 401) return refusedJob('Disconnected. OctoPrint rejected the API key.');
    if (response.status !== 201 && response.status !== 200) {
      return refusedJob(`Disconnected. OctoPrint refused the upload (${response.status}).`);
    }
    const body = record(await response.json().catch(() => null));
    if (body?.['effectivePrint'] === false) {
      return refusedJob(`Uploaded ${name}. The print did not start.`);
    }
    return { connection: 'connected', started: true, paused: false, filename: name, detail: `Printing ${name}.` };
  } catch {
    return refusedJob('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}

export async function controlOctoPrint(
  address: PrinterAddress,
  apiKey: string,
  action: PrintControl,
  fetchImpl: typeof fetch,
  timeoutMs = 8_000,
): Promise<PrintJobResult> {
  if (!apiKey.trim()) return refusedJob('Disconnected. Enter the OctoPrint API key.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${httpOrigin(address)}/api/job`, {
      method: 'POST',
      headers: { ...headers(apiKey.trim()), 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'pause', action }),
      signal: controller.signal,
    });
    if (response.status !== 204 && response.status !== 200) {
      return refusedJob(`Disconnected. OctoPrint refused ${action} (${response.status}).`);
    }
    const paused = action === 'pause';
    return { connection: 'connected', started: false, paused, filename: null, detail: paused ? 'Paused.' : 'Printing.' };
  } catch {
    return refusedJob('Disconnected. The printer did not answer.');
  } finally {
    clearTimeout(timer);
  }
}
