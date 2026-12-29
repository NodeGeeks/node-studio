import { strToU8, unzipSync, unzlibSync, zipSync, zlibSync } from 'fflate';
import type { PrinterProfile } from '@nodestudio/shared';

/**
 * Prusa SL1 archive. It is a zip of `config.ini` plus one 8-bit grayscale PNG
 * per layer. PrusaSlicer writes this layout. Original Prusa SL1 and SL1S SPEED
 * read it. This is not a ChiTu `.ctb`, `.goo`, or Photon `.pwmx` file.
 *
 * PrusaSlicer stores the panel in portrait: 1440×2560 for the SL1 and
 * 1620×2560 for the SL1S. `printerModel` is `SL1` or `SL1S`. The firmware
 * refuses a different model. It fades exposure from `expTimeFirst` on the
 * first layer to `expTime` across `numFade` layers, and the last of those
 * layers is already the normal exposure. It does not keep a run of equal
 * burn-in layers. `printTime` is stored and then discarded; the printer
 * replaces it with its own tilt timing.
 */
export interface Sl1Archive {
  bytes: Uint8Array;
  extension: 'sl1' | 'sl1s';
  printerModel: string;
  width: number;
  height: number;
  matchesPrinter: boolean;
  /** True when the profile's burn-in plateau is what the SL1 firmware will expose. */
  scheduleMatches: boolean;
  jobName: string;
}

interface Sl1Machine {
  model: 'SL1' | 'SL1S';
  extension: 'sl1' | 'sl1s';
  label: string;
  portrait: boolean;
}

const machines: Array<Sl1Machine & { width: number; height: number }> = [
  { model: 'SL1', extension: 'sl1', label: 'Original Prusa SL1', width: 1440, height: 2560, portrait: true },
  { model: 'SL1', extension: 'sl1', label: 'Original Prusa SL1', width: 2560, height: 1440, portrait: false },
  { model: 'SL1S', extension: 'sl1s', label: 'Original Prusa SL1S SPEED', width: 1620, height: 2560, portrait: true },
  { model: 'SL1S', extension: 'sl1s', label: 'Original Prusa SL1S SPEED', width: 2560, height: 1620, portrait: false },
];

export function nativeMaskSize(
  bed: { x: number; y: number },
  xyResolutionMicrons: number,
): { width: number; height: number } {
  const pitchMm = Math.max(xyResolutionMicrons, 1) / 1000;
  return {
    width: Math.max(1, Math.round(bed.x / pitchMm)),
    height: Math.max(1, Math.round(bed.y / pitchMm)),
  };
}

export function sl1Machine(width: number, height: number): {
  model: string;
  extension: 'sl1' | 'sl1s';
  label: string;
  matchesPrinter: boolean;
  portrait: boolean;
} {
  const found = machines.find((machine) => machine.width === width && machine.height === height);
  if (!found) {
    return {
      model: 'NodeStudio',
      extension: 'sl1',
      label: 'Prusa SL1 archive',
      matchesPrinter: false,
      portrait: false,
    };
  }
  return { ...found, matchesPrinter: true };
}

/**
 * Fade count the SL1 firmware reads. With one burn-in layer, `numFade` is
 * `transition + 2`: the first layer is the burn-in exposure, the middle
 * layers fade, and the last fade layer is the normal exposure.
 * A longer burn-in run cannot be stored, so the count still includes it and
 * {@link sl1ScheduleMatches} reports the difference.
 */
export function sl1NumFade(profile: PrinterProfile): number {
  const span =
    profile.burnInLayerCount <= 1
      ? profile.transitionLayerCount + 2
      : profile.burnInLayerCount + profile.transitionLayerCount + 1;
  return Math.min(200, Math.max(2, span));
}

/** The SL1 holds only the first layer at the burn-in exposure, then fades. */
export function sl1ScheduleMatches(profile: PrinterProfile): boolean {
  if (profile.burnInExposureTimeS === profile.exposureTimeS) return true;
  if (profile.burnInLayerCount > 1) return false;
  if (profile.burnInLayerCount === 0 && profile.transitionLayerCount > 0) return false;
  return true;
}

export function sl1JobName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  return cleaned || 'part';
}

export function encodeSl1(input: {
  jobName: string;
  profile: PrinterProfile;
  layerHeightMm: number;
  width: number;
  height: number;
  layers: Array<{ gray: Uint8Array }>;
  volumeMl: number;
  printTimeS: number;
  now?: Date;
}): Sl1Archive {
  if (input.layers.length === 0) throw new Error('The mesh has no sliceable height.');
  if (input.layers.length > 99_999) throw new Error('A Prusa SL1 file holds at most 99999 layers.');
  const jobName = sl1JobName(input.jobName);
  const machine = sl1Machine(input.width, input.height);
  const expTimeFirst = input.profile.burnInLayerCount > 0 ? input.profile.burnInExposureTimeS : input.profile.exposureTimeS;
  const fade = sl1NumFade(input.profile);
  const numSlow = Math.min(input.layers.length, fade);
  const numFast = Math.max(0, input.layers.length - numSlow);
  const created = sl1Timestamp(input.now ?? new Date());
  const config = [
    `jobDir = ${jobName}`,
    `expTime = ${iniNumber(input.profile.exposureTimeS)}`,
    `expTimeFirst = ${iniNumber(expTimeFirst)}`,
    'expUserProfile = 0',
    `layerHeight = ${iniNumber(input.layerHeightMm)}`,
    `numFade = ${fade}`,
    `numSlow = ${numSlow}`,
    `numFast = ${numFast}`,
    `usedMaterial = ${iniNumber(Math.max(0, input.volumeMl))}`,
    `materialName = ${iniText(input.profile.materialType)}`,
    `printerModel = ${machine.model}`,
    'printerVariant = default',
    'printerProfile = NodeStudio',
    `printProfile = ${iniNumber(input.layerHeightMm)}`,
    `printTime = ${iniNumber(input.printTimeS)}`,
    `fileCreationTimestamp = ${created}`,
    'prusaSlicerVersion = NodeStudio',
    'action = print',
    '',
  ].join('\n');
  const side = [
    '# NodeStudio resin profile. The SL1 firmware reads config.ini and ignores this file.',
    `burnInLayerCount = ${input.profile.burnInLayerCount}`,
    `burnInExposureTimeS = ${iniNumber(input.profile.burnInExposureTimeS)}`,
    `transitionLayerCount = ${input.profile.transitionLayerCount}`,
    `exposureTimeS = ${iniNumber(input.profile.exposureTimeS)}`,
    `liftHeightMm = ${iniNumber(input.profile.liftHeightMm)}`,
    `liftSpeedMmS = ${iniNumber(input.profile.liftSpeedMmS)}`,
    `antiAliasing = ${input.profile.antiAliasing}`,
    `resinHollowEnabled = ${input.profile.resinHollowEnabled ? 1 : 0}`,
    `resinShellThicknessMm = ${iniNumber(input.profile.resinShellThicknessMm)}`,
    `resinDrainHoleCount = ${input.profile.resinDrainHoleCount}`,
    `resinDrainHoleDiameterMm = ${iniNumber(input.profile.resinDrainHoleDiameterMm)}`,
    `resinLatticeEnabled = ${input.profile.resinLatticeEnabled ? 1 : 0}`,
    `resinLatticeSpacingMm = ${iniNumber(input.profile.resinLatticeSpacingMm)}`,
    `maskWidth = ${input.width}`,
    `maskHeight = ${input.height}`,
    '',
  ].join('\n');
  const files: Record<string, Uint8Array> = {
    'config.ini': strToU8(config),
    'prusaslicer.ini': strToU8(side),
  };
  input.layers.forEach((layer, index) => {
    if (layer.gray.length !== input.width * input.height) {
      throw new Error('A resin layer does not match the mask size.');
    }
    const fileName = `${jobName}${String(index).padStart(5, '0')}.png`;
    files[fileName] = encodeGrayPng(input.width, input.height, layer.gray);
  });
  return {
    bytes: zipSync(files, { level: 1 }),
    extension: machine.extension,
    printerModel: machine.model,
    width: input.width,
    height: input.height,
    matchesPrinter: machine.matchesPrinter,
    scheduleMatches: sl1ScheduleMatches(input.profile),
    jobName,
  };
}

export function readSl1(bytes: Uint8Array): {
  config: Record<string, string>;
  layers: Array<{ name: string; width: number; height: number; gray: Uint8Array }>;
} {
  const archive = unzipSync(bytes);
  const configBytes = archive['config.ini'];
  if (!configBytes) throw new Error('The SL1 archive has no config.ini.');
  const config = parseIni(new TextDecoder().decode(configBytes));
  const layers = Object.keys(archive)
    .filter((name) => name.toLowerCase().endsWith('.png') && !name.startsWith('thumbnail/'))
    .sort()
    .map((name) => {
      const image = decodeGrayPng(archive[name] ?? new Uint8Array());
      return { name, ...image };
    });
  return { config, layers };
}

export function encodeGrayPng(width: number, height: number, gray: Uint8Array): Uint8Array {
  if (gray.length !== width * height) throw new Error('PNG size does not match the mask.');
  const raw = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const from = y * width;
    raw.set(gray.subarray(from, from + width), y * (width + 1) + 1);
  }
  const signature = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 0;
  return concat([signature, pngChunk('IHDR', header), pngChunk('IDAT', zlibSync(raw, { level: 1 })), pngChunk('IEND', new Uint8Array())]);
}

export function decodeGrayPng(bytes: Uint8Array): { width: number; height: number; gray: Uint8Array } {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let index = 0; index < signature.length; index += 1) {
    if (bytes[index] !== signature[index]) throw new Error('Layer image is not a PNG.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(bytes[offset + 4] ?? 0, bytes[offset + 5] ?? 0, bytes[offset + 6] ?? 0, bytes[offset + 7] ?? 0);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const crc = view.getUint32(offset + 8 + length);
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== crc) throw new Error('PNG checksum failed.');
    if (type === 'IHDR') {
      width = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
      height = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(4);
      if (data[8] !== 8 || data[9] !== 0) throw new Error('Layer PNG must be 8-bit grayscale.');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  const compressed = concat(idat);
  const raw = unzlibSync(compressed);
  const gray = new Uint8Array(width * height);
  const stride = width + 1;
  if (raw.length < stride * height) throw new Error('PNG layer is shorter than its header.');
  for (let y = 0; y < height; y += 1) {
    if (raw[y * stride] !== 0) throw new Error('PNG layer uses an unexpected row filter.');
    gray.set(raw.subarray(y * stride + 1, y * stride + 1 + width), y * width);
  }
  return { width, height, gray };
}

function parseIni(text: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith(';')) continue;
    const split = trimmed.indexOf('=');
    if (split < 0) continue;
    values[trimmed.slice(0, split).trim()] = trimmed.slice(split + 1).trim();
  }
  return values;
}

function iniNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value * 1000) / 1000);
}

function iniText(value: string): string {
  return value.replace(/[\r\n=]/g, ' ').trim() || 'resin';
}

function sl1Timestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} at ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} UTC`;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const length = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const crcTable = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
  let crc = index;
  for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  crcTable[index] = crc >>> 0;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.length; index += 1) {
    crc = (crcTable[(crc ^ (data[index] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
