import type { PrinterProfile } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import { rasterizeLayer } from './layer-image.js';
import { planSlices, type SlicePlan } from './slice-plan.js';

export interface ResinLayerImage {
  index: number;
  zMm: number;
  exposureTimeS: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  filledPixels: number;
}

export interface ResinSlice {
  layerHeightMm: number;
  exposureTimeS: number;
  layers: ResinLayerImage[];
  note: string;
  plan: SlicePlan;
}

/**
 * Cross-section images for an MSLA vat. Each layer uses the profile exposure time.
 * This does not call a filament slicer and it does not build a nozzle toolpath.
 */
export function sliceResin(input: {
  mesh: CompiledMesh;
  profile: PrinterProfile;
  bed: { x: number; y: number };
  maxLayers?: number;
}): ResinSlice {
  if (input.profile.kinematics !== 'MSLA') {
    throw new Error('Resin slice is for MSLA profiles. FDM slicing is unchanged.');
  }
  const plan = planSlices({
    bounds: input.mesh.bounds,
    profile: input.profile,
    maxLayers: input.maxLayers,
  });
  const exposureTimeS = input.profile.exposureTimeS;
  const layers: ResinLayerImage[] = plan.layers.map((layer) => {
    const image = rasterizeLayer({
      mesh: input.mesh,
      zMm: layer.zMm,
      bed: input.bed,
      color: { r: 122, g: 215, b: 226 },
      longEdge: 96,
    });
    return {
      index: layer.index,
      zMm: layer.zMm,
      exposureTimeS,
      width: image.width,
      height: image.height,
      rgba: image.rgba,
      filledPixels: image.filledPixels,
    };
  });
  const coarsened = plan.note.includes('raised') ? ' Layer height was raised so the slice stays readable.' : '';
  const note = `MSLA slice at ${plan.layerHeightMm} mm. ${layers.length} layer images, each exposed for ${exposureTimeS} s. Resin has no nozzle. This slice is not sent to Moonraker.${coarsened}`;
  return {
    layerHeightMm: plan.layerHeightMm,
    exposureTimeS,
    layers,
    note,
    plan: {
      source: 'plan',
      kinematics: 'MSLA',
      layerHeightMm: plan.layerHeightMm,
      layers: layers.map((layer) => ({ index: layer.index, zMm: layer.zMm, loops: [] })),
      note,
    },
  };
}

/** Text record of the resin slice. It lists exposure per layer and does not extrude. */
export function resinSliceToText(slice: ResinSlice): string {
  const lines = [
    '; NodeStudio MSLA slice',
    '; Resin has no nozzle. These are layer images, not a nozzle toolpath.',
    '; This slice is not sent to Moonraker.',
    `; exposure seconds: ${slice.exposureTimeS}`,
    `; layer height mm: ${slice.layerHeightMm}`,
    `; layers: ${slice.layers.length}`,
  ];
  for (const layer of slice.layers) {
    lines.push(
      `;LAYER:${layer.index} z=${layer.zMm.toFixed(3)} exposure=${layer.exposureTimeS} filled=${layer.filledPixels}`,
    );
  }
  lines.push('; end');
  return `${lines.join('\n')}\n`;
}
