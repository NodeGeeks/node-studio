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
import { maskPreviewRgba, rasterizeMask, type LayerMask } from './layer-image.js';
import { applyResinHollow, resinHollowNote } from './resin-hollow.js';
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
function paintSupportsOnMask(
  mask: LayerMask,
  zMm: number,
  bed: { x: number; y: number },
  supports?: ResinSupportPlan | null,
): LayerMask {
  if (!supports || supports.supports.length === 0) return mask;
  const extra = paintResinSupports({
    gray: mask.gray,
    width: mask.width,
    height: mask.height,
    bed,
    zMm,
    plan: supports,
  });
  return { ...mask, filledPixels: mask.filledPixels + extra };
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
  const masks = hollowResinMasks({
    mesh: input.mesh,
    profile: input.profile,
    bed: input.bed,
    plan,
    longEdge: resinPreviewLongEdge,
    supports: input.supports,
  });
  const layers: ResinLayerImage[] = plan.layers.map((layer, index) => {
    const image =
      masks[index] ??
      rasterizeMask({
        mesh: input.mesh,
        zMm: layer.zMm,
        bed: input.bed,
        antiAliasing: input.profile.antiAliasing,
        longEdge: resinPreviewLongEdge,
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
  return `MSLA slice at ${plan.layerHeightMm} mm. ${plan.layers.length} layer images, ${burn}, ${transition}, then ${profile.exposureTimeS} s. Anti-aliasing is ${aa}. Resin has no nozzle.${resinHollowNote(profile, plan.layerHeightMm)} This slice is not sent to Moonraker. Export writes a Prusa SL1 archive, a zip of config.ini and one 8-bit grayscale PNG per layer. ${printer}${plateau}${range}${coarsened}${supportNote}`;
}

function hollowResinMasks(input: {
  mesh: CompiledMesh;
  profile: PrinterProfile;
  bed: { x: number; y: number };
  plan: { layerHeightMm: number; layers: Array<{ zMm: number }> };
  longEdge?: number;
  size?: { width: number; height: number };
  supports?: ResinSupportPlan | null;
}): LayerMask[] {
  const masks = input.plan.layers.map((layer) =>
    rasterizeMask({
      mesh: input.mesh,
      zMm: layer.zMm,
      bed: input.bed,
      antiAliasing: input.profile.antiAliasing,
      longEdge: input.longEdge,
      size: input.size,
    }),
  );
  const hollowed = applyResinHollow({
    masks,
    zMm: input.plan.layers.map((layer) => layer.zMm),
    layerHeightMm: input.plan.layerHeightMm,
    bed: input.bed,
    profile: input.profile,
  });
  return hollowed.map((mask, index) =>
    paintSupportsOnMask(mask, input.plan.layers[index]?.zMm ?? 0, input.bed, input.supports),
  );
}

function resinVolumeMl(masks: LayerMask[], bed: { x: number; y: number }, layerHeightMm: number, fallbackMm3: number): number {
  const first = masks[0];
  if (!first) return Math.max(0, fallbackMm3 / 1000);
  const pixelMm2 = (Math.max(bed.x, 1e-6) / first.width) * (Math.max(bed.y, 1e-6) / first.height);
  let volumeMm3 = 0;
  for (const mask of masks) {
    let coverage = 0;
    for (let index = 0; index < mask.gray.length; index += 1) coverage += (mask.gray[index] ?? 0) / 255;
    volumeMm3 += coverage * pixelMm2 * layerHeightMm;
  }
  return Math.max(0, volumeMm3 / 1000);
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
  const masks = hollowResinMasks({
    mesh: input.mesh,
    profile: input.profile,
    bed: input.bed,
    plan,
    size,
    supports: input.supports,
  });
  const layers = masks.map((mask) => ({ gray: mask.gray }));
  return encodeSl1({
    jobName: input.jobName,
    profile: input.profile,
    layerHeightMm: plan.layerHeightMm,
    width: size.width,
    height: size.height,
    layers,
    volumeMl: resinVolumeMl(masks, input.bed, plan.layerHeightMm, input.mesh.volumeMm3),
    printTimeS: estimateResinSeconds(input.profile, layers.length),
    now: input.now,
  });
}
