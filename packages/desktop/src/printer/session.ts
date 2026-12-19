import { closeAnycubic, controlAnycubic, readAnycubic, uploadAndStartAnycubic, anycubicCameraUrl } from './anycubic.js';
import { closeBambu, controlBambu, readBambu, readBambuSnapshot, uploadAndStartBambu } from './bambu.js';
import { grabCameraFrame, snapshotDataUrl } from './camera-frame.js';
import { readMoonraker } from './moonraker.js';
import { controlPrint, uploadAndStartPrint } from './moonraker-print.js';
import { controlOctoPrint, readOctoPrint, uploadAndStartOctoPrint } from './octoprint.js';
import { controlPrusaLink, readPrusaLink, readPrusaLinkSnapshot, uploadAndStartPrusaLink } from './prusalink.js';
import { closeSdcp, controlSdcp, discoverSdcp, readSdcp, refuseSdcpUpload, sdcpVideoUrl } from './sdcp.js';
import {
  disconnectedMonitor,
  isPrinterProtocol,
  parsePrinterAddress,
  refusedJob,
  type DiscoveredPrinter,
  type PrintControl,
  type PrintJobResult,
  type PrinterMonitorState,
  type PrinterProtocol,
  type PrinterTarget,
} from './types.js';

export interface PrintPayload {
  filename: string;
  gcode: string;
  bytes: Uint8Array | null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function parsePrinterTarget(payload: unknown): { ok: true; target: PrinterTarget } | { ok: false; message: string; protocol: PrinterProtocol } {
  const record = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
  const protocol = isPrinterProtocol(record?.['protocol']) ? record['protocol'] : 'moonraker';
  const host = text(record?.['host']);
  const port = typeof record?.['port'] === 'number' ? record['port'] : 0;
  const address = parsePrinterAddress(host, port);
  if (!address.ok) return { ok: false, message: address.message, protocol };
  return {
    ok: true,
    target: {
      protocol,
      host: address.address.host,
      port: address.address.port,
      apiKey: text(record?.['apiKey']),
      username: text(record?.['username']),
      serial: text(record?.['serial']),
    },
  };
}

export async function closePrinterSessions(): Promise<void> {
  await Promise.all([closeBambu(), closeSdcp(), closeAnycubic()]);
}

export async function queryPrinter(target: PrinterTarget, fetchImpl: typeof fetch): Promise<PrinterMonitorState> {
  if (target.protocol !== 'bambu') await closeBambu();
  if (target.protocol !== 'sdcp') await closeSdcp();
  if (target.protocol !== 'anycubic') await closeAnycubic();
  if (target.protocol === 'moonraker') return readMoonraker(target, fetchImpl);
  if (target.protocol === 'prusalink') {
    return readPrusaLink(target, { username: target.username, password: target.apiKey }, fetchImpl);
  }
  if (target.protocol === 'octoprint') return readOctoPrint(target, target.apiKey, fetchImpl);
  if (target.protocol === 'bambu') return readBambu(target);
  if (target.protocol === 'sdcp') return readSdcp(target);
  return readAnycubic(target, fetchImpl);
}

export async function startPrinterJob(target: PrinterTarget, payload: PrintPayload, fetchImpl: typeof fetch): Promise<PrintJobResult> {
  if (target.protocol === 'moonraker') return uploadAndStartPrint(target, payload.filename, payload.gcode, fetchImpl);
  if (target.protocol === 'octoprint') return uploadAndStartOctoPrint(target, target.apiKey, payload.filename, payload.gcode, fetchImpl);
  if (target.protocol === 'prusalink') {
    const bytes = payload.bytes ?? (payload.gcode ? new TextEncoder().encode(payload.gcode) : new Uint8Array());
    return uploadAndStartPrusaLink(target, { username: target.username, password: target.apiKey }, payload.filename, bytes, fetchImpl);
  }
  if (target.protocol === 'bambu') {
    const bytes = payload.bytes ?? new Uint8Array();
    return uploadAndStartBambu(target, payload.filename, bytes);
  }
  if (target.protocol === 'sdcp') return refuseSdcpUpload();
  return uploadAndStartAnycubic(target, payload.filename, payload.gcode, fetchImpl);
}

export async function controlPrinterJob(target: PrinterTarget, action: PrintControl, fetchImpl: typeof fetch): Promise<PrintJobResult> {
  if (target.protocol === 'moonraker') return controlPrint(target, action, fetchImpl);
  if (target.protocol === 'octoprint') return controlOctoPrint(target, target.apiKey, action, fetchImpl);
  if (target.protocol === 'prusalink') {
    return controlPrusaLink(target, { username: target.username, password: target.apiKey }, action, fetchImpl);
  }
  if (target.protocol === 'bambu') return controlBambu(target, action);
  if (target.protocol === 'sdcp') return controlSdcp(target, action);
  return controlAnycubic(target, action, fetchImpl);
}

export async function discoverPrinters(protocol: PrinterProtocol): Promise<DiscoveredPrinter[]> {
  if (protocol === 'sdcp') return discoverSdcp();
  return [];
}

export async function readPrinterCamera(
  target: PrinterTarget,
  fetchImpl: typeof fetch,
): Promise<{ mime: string; dataUrl: string } | null> {
  if (target.protocol === 'prusalink') {
    const snap = await readPrusaLinkSnapshot(target, { username: target.username, password: target.apiKey }, fetchImpl);
    return snap ? { mime: snap.mime, dataUrl: snapshotDataUrl(snap.mime, snap.bytes) } : null;
  }
  if (target.protocol === 'bambu') {
    const snap = await readBambuSnapshot(target);
    return snap ? { mime: snap.mime, dataUrl: snapshotDataUrl(snap.mime, snap.bytes) } : null;
  }
  if (target.protocol === 'sdcp') {
    const url = sdcpVideoUrl();
    if (!url) return null;
    const frame = await grabCameraFrame(url);
    return frame ? { mime: 'image/jpeg', dataUrl: snapshotDataUrl('image/jpeg', frame) } : null;
  }
  if (target.protocol === 'anycubic') {
    const url = anycubicCameraUrl();
    if (!url) return null;
    const frame = await grabCameraFrame(url);
    return frame ? { mime: 'image/jpeg', dataUrl: snapshotDataUrl('image/jpeg', frame) } : null;
  }
  return null;
}

export function disconnectedQuery(payload: unknown): PrinterMonitorState {
  const parsed = parsePrinterTarget(payload);
  if (!parsed.ok) return disconnectedMonitor(parsed.message, parsed.protocol);
  return disconnectedMonitor('Disconnected.', parsed.target.protocol);
}

export function refusedPrint(): PrintJobResult {
  return refusedJob('Disconnected.');
}
