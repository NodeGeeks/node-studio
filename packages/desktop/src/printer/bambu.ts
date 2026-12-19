import { BambuError, BambuPrinter } from 'bambu-js';
import {
  connectedMonitor,
  disconnectedMonitor,
  progressFraction,
  refusedJob,
  safePrintName,
  type PrintControl,
  type PrintJobResult,
  type PrinterMonitorState,
  type PrinterTarget,
} from './types.js';

const protocol = 'bambu' as const;

export const bambuModeNote =
  'Commands need LAN Only Mode and Developer Mode. Without both, firmware since early 2025 can still report status and ignores print, pause, and resume.';

interface BambuSession {
  key: string;
  printer: BambuPrinter;
}

let session: BambuSession | null = null;

function sessionKey(target: PrinterTarget): string {
  return `${target.host}|${target.serial}|${target.apiKey}|${target.port}`;
}

function modeDetail(message: string): string {
  return `${message} ${bambuModeNote}`;
}

function bambuMessage(error: unknown): string {
  if (error instanceof BambuError) {
    if (error.code === 'AUTHENTICATION_FAILED') return 'Disconnected. Bambu rejected the access code.';
    if (error.code === 'COMMAND_FAILED' || error.code === 'FILE_TRANSFER_FAILED') {
      return modeDetail(`Disconnected. The printer refused the command.`);
    }
    return `Disconnected. ${error.message}`;
  }
  return 'Disconnected. The printer did not answer.';
}

async function printerFor(target: PrinterTarget): Promise<BambuPrinter> {
  const key = sessionKey(target);
  if (session && session.key === key && session.printer.connected) return session.printer;
  if (session) {
    await session.printer.disconnect().catch(() => undefined);
    session = null;
  }
  const printer = new BambuPrinter({
    host: target.host,
    serial: target.serial,
    accessCode: target.apiKey,
    port: target.port || 8883,
    reconnect: false,
    connectTimeout: 8_000,
  });
  await printer.connect();
  session = { key, printer };
  return printer;
}

export async function closeBambu(): Promise<void> {
  if (!session) return;
  const current = session;
  session = null;
  await current.printer.disconnect().catch(() => undefined);
}

function activityOf(state: string): PrinterMonitorState['activity'] {
  if (state === 'printing' || state === 'preparing') return 'printing';
  if (state === 'paused') return 'paused';
  if (state === 'finished') return 'complete';
  if (state === 'failed') return 'error';
  return 'idle';
}

export async function readBambu(target: PrinterTarget): Promise<PrinterMonitorState> {
  if (!target.serial.trim() || !target.apiKey.trim()) {
    return disconnectedMonitor('Disconnected. Enter the Bambu serial number and LAN access code.', protocol);
  }
  try {
    const printer = await printerFor(target);
    const status = printer.status;
    const activity = activityOf(status.state);
    const filename = status.job.name ?? status.job.file;
    const progress = progressFraction(status.job.progress, 'percent');
    let cameraNote: string | null = 'Bambu camera frames are read in the desktop process.';
    if (printer.model.camera === 'rtsp' && status.camera.liveview === false) {
      cameraNote = 'LAN Mode Liveview is off, so the RTSP camera is not available.';
    }
    return connectedMonitor(protocol, activity, filename ? `${status.state} · ${filename}` : status.state, {
      progress: activity === 'printing' || activity === 'paused' ? progress : null,
      filename,
      cameraNote,
    });
  } catch (error) {
    await closeBambu();
    return disconnectedMonitor(bambuMessage(error), protocol);
  }
}

export async function readBambuSnapshot(target: PrinterTarget): Promise<{ mime: string; bytes: Uint8Array } | null> {
  try {
    const printer = await printerFor(target);
    const frame = await printer.camera.snapshot();
    if (!frame.data || frame.data.byteLength === 0) return null;
    return { mime: 'image/jpeg', bytes: new Uint8Array(frame.data) };
  } catch {
    return null;
  }
}

/**
 * Upload a sliced Bambu 3MF and start it. Plain G-code is not a Bambu print file.
 * A refused command stays disconnected and does not report a running print.
 */
export async function uploadAndStartBambu(target: PrinterTarget, filename: string, bytes: Uint8Array): Promise<PrintJobResult> {
  if (!target.serial.trim() || !target.apiKey.trim()) {
    return refusedJob('Disconnected. Enter the Bambu serial number and LAN access code.');
  }
  const lower = filename.toLowerCase();
  if (bytes.byteLength === 0) return refusedJob('Disconnected. There is no print file to send.');
  try {
    const printer = await printerFor(target);
    if (!lower.endsWith('.3mf')) {
      const uploaded = safePrintName(filename, 'gcode');
      await printer.files.upload(bytes, `/${uploaded}`);
      return refusedJob(
        `Uploaded ${uploaded}. Bambu printers start a sliced 3MF, so this G-code was not started. ${bambuModeNote}`,
      );
    }
    const name = safePrintName(filename, '3mf');
    await printer.uploadAndPrint(bytes, { file: `/${name}` });
    const status = await printer.waitFor((item) => item.state === 'preparing' || item.state === 'printing' || item.state === 'paused', {
      timeout: 20_000,
    });
    if (status.state !== 'preparing' && status.state !== 'printing' && status.state !== 'paused') {
      return refusedJob(modeDetail(`Uploaded ${name}. The print did not start.`));
    }
    return { connection: 'connected', started: true, paused: status.state === 'paused', filename: name, detail: `Printing ${name}.` };
  } catch (error) {
    return refusedJob(bambuMessage(error));
  }
}

export async function controlBambu(target: PrinterTarget, action: PrintControl): Promise<PrintJobResult> {
  if (!target.serial.trim() || !target.apiKey.trim()) {
    return refusedJob('Disconnected. Enter the Bambu serial number and LAN access code.');
  }
  try {
    const printer = await printerFor(target);
    if (action === 'pause') await printer.pause();
    else await printer.resume();
    const want = action === 'pause' ? 'paused' : 'printing';
    const status = await printer.waitFor((item) => item.state === want || (action === 'resume' && item.state === 'preparing'), {
      timeout: 15_000,
    });
    if (action === 'pause' && status.state !== 'paused') {
      return refusedJob(modeDetail('Disconnected. The printer did not pause.'));
    }
    if (action === 'resume' && status.state !== 'printing' && status.state !== 'preparing') {
      return refusedJob(modeDetail('Disconnected. The printer did not resume.'));
    }
    return {
      connection: 'connected',
      started: false,
      paused: action === 'pause',
      filename: null,
      detail: action === 'pause' ? 'Paused.' : 'Printing.',
    };
  } catch (error) {
    return refusedJob(bambuMessage(error));
  }
}
