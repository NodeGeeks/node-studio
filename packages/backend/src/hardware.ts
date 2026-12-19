import type { PrinterProfile } from '@nodestudio/shared';

/** Millimetre values stored on the graph are rounded to 0.001 mm. */
export function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * FDM wall thickness. The design rule is `2 * nozzleDiameterMm`.
 * MSLA does not use this; resin features follow `featureFloor`.
 */
export function minimumWallThicknessMm(profile: PrinterProfile): number {
  return roundMm(2 * profile.nozzleDiameterMm);
}

export interface FeatureFloor {
  /** Smallest in-plane feature, millimetres. */
  minXyMm: number;
  /** Smallest vertical feature, millimetres. */
  minZMm: number;
}

/**
 * Smallest feature the repair pass may clamp up to.
 * FDM uses nozzle wall thickness on every axis.
 * MSLA uses one XY pixel and the minimum layer height, not the nozzle.
 * CNC uses the tool diameter. Laser uses a 0.1 mm mark. Neither reads the nozzle.
 */
export function featureFloor(profile: PrinterProfile): FeatureFloor {
  if (profile.kinematics === 'MSLA') {
    return {
      minXyMm: roundMm(profile.xyResolutionMicrons / 1000),
      minZMm: roundMm(profile.minLayerHeightMm),
    };
  }
  if (profile.kinematics === 'CNC') {
    return {
      minXyMm: roundMm(profile.toolDiameterMm),
      minZMm: roundMm(profile.stepdownMm),
    };
  }
  if (profile.kinematics === 'LASER') {
    return { minXyMm: 0.1, minZMm: 0.1 };
  }
  const wall = minimumWallThicknessMm(profile);
  return { minXyMm: wall, minZMm: wall };
}

export interface AlignmentPins {
  pinDiameterMm: number;
  pinLengthMm: number;
  pinClearanceMm: number;
}

/**
 * Pin size for an `AutoSplitWithPins` node on this printer.
 * Diameter stays below every build-volume axis and at least the in-plane feature floor.
 */
export function alignmentPins(profile: PrinterProfile): AlignmentPins {
  const minWall = featureFloor(profile).minXyMm;
  const minAxis = Math.min(profile.buildVolumeMm.x, profile.buildVolumeMm.y, profile.buildVolumeMm.z);
  const maxDiameter = Math.min(25, minAxis * 0.45);
  let pinDiameterMm = roundMm(Math.min(Math.max(minWall, 3), maxDiameter));
  if (pinDiameterMm >= minAxis) {
    pinDiameterMm = roundMm(minAxis / 2);
  }
  if (pinDiameterMm <= 0) {
    pinDiameterMm = roundMm(Math.min(0.1, minAxis / 2));
  }

  const pinLengthMm = roundMm(Math.min(80, minAxis * 0.25, Math.max(8, pinDiameterMm * 2)));
  const pinClearanceMm = roundMm(Math.min(profile.clearanceToleranceMm, 2, pinDiameterMm / 2));

  return {
    pinDiameterMm,
    pinLengthMm: pinLengthMm > 0 ? pinLengthMm : pinDiameterMm,
    pinClearanceMm: pinClearanceMm >= 0 ? pinClearanceMm : 0,
  };
}
