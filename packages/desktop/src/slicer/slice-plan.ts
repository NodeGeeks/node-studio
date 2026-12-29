import type { Kinematics, PrinterProfile } from '@nodestudio/shared';
import type { CompiledMesh, MeshBounds } from '../geometry/mesh.js';
import { infillLoops, infillNote } from './infill.js';

export interface SlicePoint {
  x: number;
  y: number;
}

export interface SliceLayer {
  index: number;
  zMm: number;
  loops: SlicePoint[][];
  /** Filament support beads. Absent on resin, mill, laser, and older plans. */
  supportLoops?: SlicePoint[][];
}

export interface SlicePlan {
  source: 'plan' | 'gcode';
  kinematics: Kinematics;
  layerHeightMm: number;
  layers: SliceLayer[];
  note: string;
}

export const slicerInstallHint =
  'OrcaSlicer (orca-slicer) or PrusaSlicer (prusa-slicer) is not on PATH. The bed is showing a local slice plan. Install one of those CLIs and slice again for a full toolpath.';

const defaultLayerCap = 4_000;

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Layer height for a slice. FDM stays within the nozzle. MSLA uses the resin
 * layer range and does not read `nozzleDiameterMm`.
 */
export function sliceLayerHeightMm(profile: PrinterProfile, requestedMm?: number): number {
  const min = profile.minLayerHeightMm;
  const max =
    profile.kinematics === 'MSLA' ? profile.maxLayerHeightMm : Math.min(profile.maxLayerHeightMm, profile.nozzleDiameterMm);
  const preferred = requestedMm ?? (profile.kinematics === 'MSLA' ? min : Math.min(0.2, max));
  return roundMm(clamp(preferred, min, Math.max(min, max)));
}

function rectangle(bounds: MeshBounds): SlicePoint[] {
  const { min, max } = bounds;
  if (!(max.x - min.x > 0) || !(max.y - min.y > 0)) return [];
  return [
    { x: roundMm(min.x), y: roundMm(min.y) },
    { x: roundMm(max.x), y: roundMm(min.y) },
    { x: roundMm(max.x), y: roundMm(max.y) },
    { x: roundMm(min.x), y: roundMm(max.y) },
    { x: roundMm(min.x), y: roundMm(min.y) },
  ];
}

function planNote(profile: PrinterProfile, layerHeightMm: number, coarsened: boolean): string {
  const height = `${layerHeightMm} mm`;
  const coarsenedNote = coarsened ? ' Layer height was raised so the preview stays readable.' : '';
  if (profile.kinematics === 'MSLA') {
    return `MSLA layer plan at ${height}. Resin has no nozzle. Export SL1 writes the printer file, not this layer list.${coarsenedNote}`;
  }
  const infill = infillNote(profile);
  return `Local slice plan at ${height} layers. ${infill} ${slicerInstallHint}${coarsenedNote}`.replace(/\s+/g, ' ').trim();
}

/**
 * Bounding-layer plan for the compiled mesh. This is the interface the UI and
 * tests use when the slicer binary is missing, and the preview for MSLA.
 */
export function planSlices(input: {
  bounds: MeshBounds;
  profile: PrinterProfile;
  layerHeightMm?: number;
  maxLayers?: number;
  mesh?: CompiledMesh;
}): SlicePlan {
  const cap = input.maxLayers ?? defaultLayerCap;
  const height = input.bounds.max.z - input.bounds.min.z;
  const loop = rectangle(input.bounds);
  if (!(height > 0) || loop.length === 0) {
    return {
      source: 'plan',
      kinematics: input.profile.kinematics,
      layerHeightMm: sliceLayerHeightMm(input.profile, input.layerHeightMm),
      layers: [],
      note: 'The mesh has no sliceable height.',
    };
  }
  let layerHeightMm = sliceLayerHeightMm(input.profile, input.layerHeightMm);
  let count = Math.ceil((height - 1e-6) / layerHeightMm);
  let coarsened = false;
  if (count > cap) {
    layerHeightMm = roundMm(height / cap);
    count = cap;
    coarsened = true;
  }
  count = Math.max(1, count);
  const layers: SliceLayer[] = [];
  for (let index = 0; index < count; index += 1) {
    const z = roundMm(Math.min(input.bounds.max.z, input.bounds.min.z + layerHeightMm * (index + 1)));
    const loops = [loop.map((point) => ({ ...point }))];
    if (input.profile.kinematics === 'FDM') {
      loops.push(
        ...infillLoops({
          bounds: input.bounds,
          profile: input.profile,
          layerIndex: index,
          zMm: z,
          mesh: input.mesh,
        }),
      );
    }
    layers.push({ index, zMm: z, loops });
  }
  return {
    source: 'plan',
    kinematics: input.profile.kinematics,
    layerHeightMm,
    layers,
    note: planNote(input.profile, layerHeightMm, coarsened),
  };
}
