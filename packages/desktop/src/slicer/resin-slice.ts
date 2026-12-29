import {
  antiAliasingLabel,
  resinLayerExposureS,
  resinLayerRole,
  type AntiAliasing,
  type PrinterProfile,
  type ResinLayerRole,
} from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import { formatDuration } from './axis-motion.js';
import { maskPreviewRgba, rasterizeMask } from './layer-image.js';
import { paintResinSupports, type ResinSupportPlan } from './resin-supports.js';
import { encodeSl1, nativeMaskSize, sl1Machine, sl1ScheduleMatches, type Sl1Archive } from './sl1.js';
import { planSlices, type SlicePlan } from './slice-plan.js';

/** Preview long edge. The printer file uses the profile pixel size instead. */
export const resinPreviewLongEdge = 144;

const resinColor = { r: 122, g: 215, b: 226 };

export interface ResinLayerImage {
  index: number;
  zMm: number;
  exposureTimeS: number;
  role: ResinLayerRole;
  antiAliasing: AntiAliasing;
  width: number;
  height: number;
  gray: Uint8Array;
  rgba: Uint8ClampedArray;
  filledPixels: number;
}

export interface ResinSlice {
  layerHeightMm: number;
  exposureTimeS: number;
  layers: ResinLayerImage[];
  note: string;
  plan: SlicePlan;
  printTimeS: number;
}

/**
 * Seconds for the resin job. Every layer adds its exposure, then a lift and
 * a return. This is not the FDM axis-drive estimate, and an SL1 replaces the
 * lift with its own tilt.
 */
export function estimateResinSeconds(profile: PrinterProfile, layerCount: number): number {
  const travel = (2 * profile.liftHeightMm) / Math.max(profile.liftSpeedMmS, 0.1);
  let seconds = 0;
  for (let index = 0; index < layerCount; index += 1) {
    seconds += resinLayerExposureS(profile, index) + travel;
  }
  return seconds;
}

export function resinTimeNote(profile: PrinterProfile, layerCount: number): string {
  if (layerCount <= 0) return '';
  const duration = formatDuration(estimateResinSeconds(profile, layerCount));
  return `${duration}. Each layer adds exposure plus a ${profile.liftHeightMm} mm lift and return at ${profile.liftSpeedMmS} mm/s.`;
}

/**
 * Cross-section images for an MSLA vat. Burn-in, transition, and normal
 * layers use the profile exposures. This does not call a filament slicer
 * and it does not build a nozzle toolpath.
 */
function maskWithSupports(input: {
  mesh: CompiledMesh;
  zMm: number;
  bed: { x: number; y: number };
  antiAliasing: PrinterProfile['antiAliasing'];
  longEdge?: number;
  size?: { width: number; height: number };
  supports?: ResinSupportPlan | null;
}): { width: number; height: number; gray: Uint8Array; filledPixels: number } {
  const image = rasterizeMask({
    mesh: input.mesh,
    zMm: input.zMm,
    bed: input.bed,
    antiAliasing: input.antiAliasing,
    longEdge: input.longEdge,
    size: input.size,
  });
  if (!input.supports || input.supports.supports.length === 0) return image;
  const extra = paintResinSupports({
    gray: image.gray,
    width: image.width,
    height: image.height,
    bed: input.bed,
    zMm: input.zMm,
    plan: input.supports,
  });
  return { ...image, filledPixels: image.filledPixels + extra };
}

export function sliceResin(input: {
  mesh: CompiledMesh;
  profile: PrinterProfile;
  bed: { x: number; y: number };
  maxLayers?: number;
  supports?: ResinSupportPlan | null;
}): ResinSlice {
  if (input.profile.kinematics !== 'MSLA') {
    throw new Error('Resin slice is for MSLA profiles. FDM slicing is unchanged.');
  }
  const plan = planSlices({
    bounds: input.mesh.bounds,
    profile: input.profile,
    maxLayers: input.maxLayers,
  });
  const layers: ResinLayerImage[] = plan.layers.map((layer) => {
    const image = maskWithSupports({
      mesh: input.mesh,
      zMm: layer.zMm,
      bed: input.bed,
      antiAliasing: input.profile.antiAliasing,
      longEdge: resinPreviewLongEdge,
      supports: input.supports,
    });
    return {
      index: layer.index,
      zMm: layer.zMm,
      exposureTimeS: resinLayerExposureS(input.profile, layer.index),
      role: resinLayerRole(input.profile, layer.index),
      antiAliasing: input.profile.antiAliasing,
      width: image.width,
      height: image.height,
      gray: image.gray,
      rgba: maskPreviewRgba(image.gray, resinColor),
      filledPixels: image.filledPixels,
    };
  });
  const note = resinSliceNote(input.profile, plan, input.bed);
  return {
    layerHeightMm: plan.layerHeightMm,
    exposureTimeS: input.profile.exposureTimeS,
    layers,
    note,
    printTimeS: estimateResinSeconds(input.profile, layers.length),
    plan: {
      source: 'plan',
      kinematics: 'MSLA',
      layerHeightMm: plan.layerHeightMm,
      layers: layers.map((layer) => ({ index: layer.index, zMm: layer.zMm, loops: [] })),
      note,
    },
  };
}

export function resinSliceNote(
  profile: PrinterProfile,
  plan: { layerHeightMm: number; layers: unknown[]; note: string },
  bed: { x: number; y: number },
): string {
  const native = nativeMaskSize(bed, profile.xyResolutionMicrons);
  const machine = sl1Machine(native.width, native.height);
  const aa = antiAliasingLabel(profile.antiAliasing);
  const printer = machine.matchesPrinter
    ? machine.portrait
      ? `${machine.label} can read this ${native.width}×${native.height} file (.${machine.extension}, printerModel ${machine.model}).`
      : `printerModel is ${machine.model} and the mask is ${native.width}×${native.height}. PrusaSlicer writes that panel in portrait (${machine.model === 'SL1' ? '1440×2560' : '1620×2560'}), so this landscape file can show up sideways.`
    : `This mask is ${native.width}×${native.height} px. Original Prusa SL1 reads a 1440×2560 .sl1 file (printerModel SL1). Original Prusa SL1S SPEED reads a 1620×2560 .sl1s file (printerModel SL1S). This archive uses that layout, and those printers will refuse this mask.`;
  const plateau = sl1ScheduleMatches(profile)
    ? ''
    : ` The preview keeps all ${profile.burnInLayerCount} burn-in layers at ${profile.burnInExposureTimeS} s. An SL1 or SL1S fades after the first layer.`;
  const range = profile.exposureTimeS > 60 ? ' SL1 normal exposure must be 60 s or less.' : '';
  const coarsened = plan.note.includes('raised') ? ' Layer height was raised so the slice stays readable.' : '';
  const supportNote = ' Supports are painted into the mask when they have been generated.';
  const burn =
    profile.burnInLayerCount > 0
      ? `${profile.burnInLayerCount} burn-in at ${profile.burnInExposureTimeS} s`
      : 'no burn-in layers';
  const transition =
    profile.transitionLayerCount > 0 ? `${profile.transitionLayerCount} transition` : 'no transition layers';
  return `MSLA slice at ${plan.layerHeightMm} mm. ${plan.layers.length} layer images, ${burn}, ${transition}, then ${profile.exposureTimeS} s. Anti-aliasing is ${aa}. Resin has no nozzle. This slice is not sent to Moonraker. Export writes a Prusa SL1 archive, a zip of config.ini and one 8-bit grayscale PNG per layer. ${printer}${plateau}${range}${coarsened}${supportNote}`;
}

/** Text record of the resin slice. The printer file is the SL1 archive, not this list. */
export function resinSliceToText(slice: ResinSlice): string {
  const lines = [
    '; NodeStudio MSLA slice',
    '; This text is not a printer file. Export SL1 writes a Prusa SL1 archive.',
    '; Resin has no nozzle. This slice is not sent to Moonraker.',
    `; normal exposure seconds: ${slice.exposureTimeS}`,
    `; layer height mm: ${slice.layerHeightMm}`,
    `; layers: ${slice.layers.length}`,
    `; print time seconds: ${Math.round(slice.printTimeS * 1000) / 1000}`,
  ];
  for (const layer of slice.layers) {
    lines.push(
      `;LAYER:${layer.index} z=${layer.zMm.toFixed(3)} role=${layer.role} exposure=${layer.exposureTimeS} filled=${layer.filledPixels}`,
    );
  }
  lines.push('; end');
  return `${lines.join('\n')}\n`;
}

/** Full-resolution Prusa SL1 archive for the current mesh. */
export async function resinSliceArchive(input: {
  mesh: CompiledMesh;
  profile: PrinterProfile;
  bed: { x: number; y: number };
  jobName: string;
  now?: Date;
  supports?: ResinSupportPlan | null;
}): Promise<Sl1Archive> {
  if (input.profile.kinematics !== 'MSLA') {
    throw new Error('Resin slice is for MSLA profiles. FDM slicing is unchanged.');
  }
  const plan = planSlices({ bounds: input.mesh.bounds, profile: input.profile });
  if (plan.layers.length === 0) throw new Error('The mesh has no sliceable height.');
  const size = nativeMaskSize(input.bed, input.profile.xyResolutionMicrons);
  const layers: Array<{ gray: Uint8Array }> = [];
  for (let index = 0; index < plan.layers.length; index += 1) {
    const layer = plan.layers[index];
    if (!layer) continue;
    layers.push({
      gray: maskWithSupports({
        mesh: input.mesh,
        zMm: layer.zMm,
        bed: input.bed,
        antiAliasing: input.profile.antiAliasing,
        size,
        supports: input.supports,
      }).gray,
    });
    if (index % 4 === 3) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return encodeSl1({
    jobName: input.jobName,
    profile: input.profile,
    layerHeightMm: plan.layerHeightMm,
    width: size.width,
    height: size.height,
    layers,
    volumeMl: Math.max(0, input.mesh.volumeMm3 / 1000),
    printTimeS: estimateResinSeconds(input.profile, layers.length),
    now: input.now,
  });
}
