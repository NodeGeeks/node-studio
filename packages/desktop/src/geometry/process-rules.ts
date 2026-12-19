import type { NodeGraph, PrimitiveGenerator, PrinterProfile } from '@nodestudio/shared';
import type { GeometryNotice, MeshBounds } from './mesh.js';

export interface FeatureFloor {
  /** Smallest in-plane feature, millimetres. */
  minXyMm: number;
  /** Smallest vertical feature, millimetres. */
  minZMm: number;
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Smallest feature the viewport will warn about.
 * FDM uses a 2 × nozzle wall on every axis.
 * MSLA uses one XY pixel and the minimum layer height, and does not read the nozzle.
 * CNC uses the tool diameter. Laser uses a 0.1 mm mark. Neither reads the nozzle or the resin pixel.
 */
export function featureFloor(profile: PrinterProfile): FeatureFloor {
  if (profile.kinematics === 'MSLA') {
    return {
      minXyMm: roundMm(profile.xyResolutionMicrons / 1000),
      minZMm: roundMm(profile.minLayerHeightMm),
    };
  }
  if (profile.kinematics === 'CNC') {
    const tool = roundMm(profile.toolDiameterMm);
    return { minXyMm: tool, minZMm: roundMm(profile.stepdownMm) };
  }
  if (profile.kinematics === 'LASER') {
    return { minXyMm: 0.1, minZMm: 0.1 };
  }
  const wall = roundMm(2 * profile.nozzleDiameterMm);
  return { minXyMm: wall, minZMm: wall };
}

function primitiveSpan(primitive: PrimitiveGenerator): { xy: number; z: number } {
  switch (primitive.kind) {
    case 'box':
      return { xy: Math.min(primitive.widthMm, primitive.depthMm), z: primitive.heightMm };
    case 'cylinder':
      return { xy: primitive.radiusMm * 2, z: primitive.heightMm };
    case 'sphere':
      return { xy: primitive.radiusMm * 2, z: primitive.radiusMm * 2 };
    case 'cone': {
      const radii = [primitive.bottomRadiusMm, primitive.topRadiusMm].filter((radius) => radius > 0);
      return { xy: Math.min(...radii) * 2, z: primitive.heightMm };
    }
    case 'torus':
      return { xy: primitive.tubeRadiusMm * 2, z: primitive.tubeRadiusMm * 2 };
  }
}

/** Warn when an authored primitive is below the active process. This does not change the mesh. */
export function featureNotices(graph: NodeGraph, profile: PrinterProfile): GeometryNotice[] {
  const floor = featureFloor(profile);
  const notices: GeometryNotice[] = [];
  for (const node of graph.nodes) {
    if (node.type !== 'BasePrimitive') continue;
    const span = primitiveSpan(node.primitive);
    if (span.xy >= floor.minXyMm - 1e-6 && span.z >= floor.minZMm - 1e-6) continue;
    const name = node.name ?? node.id;
    const message =
      profile.kinematics === 'MSLA'
        ? `${name} is below the MSLA floor (${floor.minXyMm} mm XY from ${profile.xyResolutionMicrons} µm, ${floor.minZMm} mm Z).`
        : profile.kinematics === 'CNC'
          ? `${name} is below the mill floor (${floor.minXyMm} mm, ${profile.toolDiameterMm} mm tool).`
          : profile.kinematics === 'LASER'
            ? `${name} is below the laser floor (${floor.minXyMm} mm).`
            : `${name} is below the FDM wall floor (${floor.minXyMm} mm, 2 × ${profile.nozzleDiameterMm} mm nozzle).`;
    notices.push({ code: 'feature-below-process', nodeId: node.id, message });
  }
  return notices;
}

/**
 * The bed is centered on XY and starts at Z = 0.
 * The same `buildVolumeMm` box is the FDM bed, the MSLA vat, and the mill or laser work area.
 */
export function bedNotices(bounds: MeshBounds, profile: PrinterProfile): GeometryNotice[] {
  const { x, y, z } = profile.buildVolumeMm;
  const eps = 0.05;
  const outside =
    bounds.min.x < -x / 2 - eps ||
    bounds.max.x > x / 2 + eps ||
    bounds.min.y < -y / 2 - eps ||
    bounds.max.y > y / 2 + eps ||
    bounds.min.z < -eps ||
    bounds.max.z > z + eps;
  if (!outside) return [];
  const kind =
    profile.kinematics === 'MSLA'
      ? 'MSLA bed'
      : profile.kinematics === 'CNC'
        ? 'CNC work area'
        : profile.kinematics === 'LASER'
          ? 'laser work area'
          : 'FDM bed';
  return [
    {
      code: 'outside-bed',
      message: `Mesh extends past the ${kind} (${x} × ${y} × ${z} mm).`,
    },
  ];
}

export interface SuggestedPins {
  pinDiameterMm: number;
  pinLengthMm: number;
  pinClearanceMm: number;
}

/**
 * Alignment pins for a new `AutoSplitWithPins` node.
 * FDM starts from the nozzle wall. MSLA starts from the pixel pitch and does not read the nozzle.
 */
export function suggestedPins(profile: PrinterProfile): SuggestedPins {
  const floor = featureFloor(profile);
  const minAxis = Math.min(profile.buildVolumeMm.x, profile.buildVolumeMm.y, profile.buildVolumeMm.z);
  const preferred =
    profile.kinematics === 'MSLA' || profile.kinematics === 'LASER'
      ? Math.max(floor.minXyMm, 1.2)
      : Math.max(floor.minXyMm, 3);
  let pinDiameterMm = roundMm(Math.min(8, preferred, minAxis * 0.45));
  if (!(pinDiameterMm > 0) || pinDiameterMm >= minAxis) {
    pinDiameterMm = roundMm(Math.min(minAxis / 2, 8));
  }
  let pinLengthMm = roundMm(Math.min(12, minAxis * 0.25, Math.max(pinDiameterMm * 2, floor.minZMm)));
  if (!(pinLengthMm > 0)) pinLengthMm = roundMm(Math.min(1, minAxis / 2));
  let pinClearanceMm = roundMm(Math.min(profile.clearanceToleranceMm, 2, pinDiameterMm / 2));
  if (pinClearanceMm < 0) pinClearanceMm = 0;
  return { pinDiameterMm, pinLengthMm, pinClearanceMm };
}
