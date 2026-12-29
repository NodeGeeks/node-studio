import { z } from 'zod';
import { positiveLengthMm, resourceIdSchema } from './units.js';

export const kinematicsSchema = z.enum(['FDM', 'MSLA', 'CNC', 'LASER']);

/** How a laser job uses the silhouette of the model on the bed. */
export const laserModeSchema = z.enum(['engrave', 'cut']);

export const buildVolumeMmSchema = z
  .object({
    x: positiveLengthMm,
    y: positiveLengthMm,
    z: positiveLengthMm,
  })
  .strict();

const layerHeightMm = z.number().finite().positive().min(0.01).max(2);
const nozzleDiameterMm = z.number().finite().positive().min(0.05).max(3);
const xyResolutionMicrons = z.number().finite().positive().min(1).max(2_000);
const clearanceToleranceMm = z.number().finite().positive().max(5);
/** Percent the material contracts as it cures. 0 leaves the mesh unchanged. */
const materialShrinkagePercent = z.number().finite().min(0).max(20).default(0);
const printSpeedMmS = z.number().finite().min(1).max(500);
const hotendTempC = z.number().finite().min(0).max(450);
const bedTempC = z.number().finite().min(0).max(150);
const exposureTimeS = z.number().finite().min(0.1).max(120);
const burnInLayerCount = z.number().int().min(0).max(200);
const burnInExposureTimeS = z.number().finite().min(0.1).max(120);
const transitionLayerCount = z.number().int().min(0).max(200);
const liftHeightMm = z.number().finite().min(0).max(50);
const liftSpeedMmS = z.number().finite().min(0.1).max(50);
const toolDiameterMm = z.number().finite().positive().min(0.1).max(50);
const stepdownMm = z.number().finite().positive().min(0.05).max(20);
const millFeedMmMin = z.number().finite().min(10).max(20_000);
const millPlungeMmMin = z.number().finite().min(10).max(5_000);
const millSafeZMm = z.number().finite().min(0.5).max(50);
const millDepthMm = z.number().finite().positive().min(0.1).max(200);
const laserPowerS = z.number().finite().min(0).max(1_000);
const laserSpeedMmMin = z.number().finite().min(10).max(20_000);
const laserPasses = z.number().int().min(1).max(20);
const resinShellThicknessMm = z.number().finite().positive().min(0.01).max(20);
const resinDrainHoleCount = z.number().int().min(0).max(16);
const resinDrainHoleDiameterMm = z.number().finite().positive().min(0.1).max(20);
const resinLatticeSpacingMm = z.number().finite().positive().min(0.5).max(50);

/** How the layer mask softens pixel edges. Off is a hard black-and-white mask. */
export const antiAliasingSchema = z.enum(['off', 'smooth', 'sharpen', 'contrast']);

/**
 * Uniform scale applied at slice and export so a part that shrinks by
 * `percent` still matches the designed size. 0 percent stays 1.
 * Clearance is a separate offset and is not included here.
 */
export function shrinkageCompensation(percent: number): number {
  if (!Number.isFinite(percent) || percent <= 0) return 1;
  const clamped = Math.min(percent, 20);
  return 1 / (1 - clamped / 100);
}

/** Friendly defaults for a PLA print and a short resin exposure. Older profiles omit these. */
export function defaultPrintSettings(): {
  printSpeedMmS: number;
  hotendTempC: number;
  bedTempC: number;
  exposureTimeS: number;
  burnInLayerCount: number;
  burnInExposureTimeS: number;
  transitionLayerCount: number;
  liftHeightMm: number;
  liftSpeedMmS: number;
  antiAliasing: AntiAliasing;
} {
  return {
    printSpeedMmS: 60,
    hotendTempC: 210,
    bedTempC: 60,
    exposureTimeS: 3,
    burnInLayerCount: 5,
    burnInExposureTimeS: 30,
    transitionLayerCount: 6,
    liftHeightMm: 6,
    liftSpeedMmS: 2,
    antiAliasing: 'off',
  };
}

export type AntiAliasing = z.infer<typeof antiAliasingSchema>;
export type LaserMode = z.infer<typeof laserModeSchema>;
export type ResinLayerRole = 'burn-in' | 'transition' | 'normal';

/** True for FDM and MSLA. CNC and laser are shop machines, not printers. */
export function isPrinterKinematics(kinematics: Kinematics): boolean {
  return kinematics === 'FDM' || kinematics === 'MSLA';
}

/** True for a CNC mill or a laser engraver. */
export function isCamKinematics(kinematics: Kinematics): boolean {
  return kinematics === 'CNC' || kinematics === 'LASER';
}

/** User-facing name for an anti-aliasing mode. */
export function antiAliasingLabel(mode: AntiAliasing): string {
  if (mode === 'smooth') return 'Smooth';
  if (mode === 'sharpen') return 'Sharpen';
  if (mode === 'contrast') return 'Contrast';
  return 'Off';
}

export function resinLayerRole(
  profile: { burnInLayerCount: number; transitionLayerCount: number },
  index: number,
): ResinLayerRole {
  if (index < profile.burnInLayerCount) return 'burn-in';
  if (index < profile.burnInLayerCount + profile.transitionLayerCount) return 'transition';
  return 'normal';
}

export function resinLayerRoleLabel(role: ResinLayerRole): string {
  if (role === 'burn-in') return 'Burn-in';
  if (role === 'transition') return 'Transition';
  return 'Normal';
}

/**
 * Smallest resin shell the slicer will keep.
 * XY uses one pixel. Z uses the slice layer height. The nozzle is unused.
 */
export function resinShellFloorMm(
  profile: { xyResolutionMicrons: number },
  layerHeightMm: number,
): { minXyMm: number; minZMm: number; minShellMm: number } {
  const minXyMm = Math.round((Math.max(profile.xyResolutionMicrons, 1) / 1000) * 1000) / 1000;
  const minZMm = Math.round(Math.max(layerHeightMm, 0.01) * 1000) / 1000;
  return { minXyMm, minZMm, minShellMm: Math.max(minXyMm, minZMm) };
}

/**
 * Exposure for one layer. Burn-in layers stay at the burn-in time.
 * Transition layers step from that time toward the normal time.
 * The layer after the last transition is the normal time.
 */
export function resinLayerExposureS(
  profile: {
    burnInLayerCount: number;
    transitionLayerCount: number;
    burnInExposureTimeS: number;
    exposureTimeS: number;
  },
  index: number,
): number {
  const bottom = profile.burnInExposureTimeS;
  const normal = profile.exposureTimeS;
  if (index < profile.burnInLayerCount) return bottom;
  const into = index - profile.burnInLayerCount;
  const fade = profile.transitionLayerCount;
  if (fade > 0 && into < fade) {
    const blended = bottom + (normal - bottom) * ((into + 1) / (fade + 1));
    return Math.round(blended * 1000) / 1000;
  }
  return normal;
}

/**
 * Which print settings the window should show.
 * FDM gets speed and heat. Resin gets exposure, lift, and anti-aliasing.
 * The other process stays hidden.
 */
export function visiblePrintSettings(kinematics: Kinematics): {
  speed: boolean;
  hotend: boolean;
  bed: boolean;
  exposure: boolean;
  burnIn: boolean;
  transition: boolean;
  lift: boolean;
  antiAliasing: boolean;
} {
  if (kinematics === 'MSLA') {
    return {
      speed: false,
      hotend: false,
      bed: false,
      exposure: true,
      burnIn: true,
      transition: true,
      lift: true,
      antiAliasing: true,
    };
  }
  if (kinematics === 'FDM') {
    return {
      speed: true,
      hotend: true,
      bed: true,
      exposure: false,
      burnIn: false,
      transition: false,
      lift: false,
      antiAliasing: false,
    };
  }
  return {
    speed: false,
    hotend: false,
    bed: false,
    exposure: false,
    burnIn: false,
    transition: false,
    lift: false,
    antiAliasing: false,
  };
}

/** How that axis is driven. A linear bearing is a guide, not a drive. */
export const axisMotionSchema = z.enum(['belt', 'leadScrew', 'ballScrew']);

const screwPitchMm = z.number().finite().positive().max(100);

/**
 * One linear axis. Belts have no pitch. Lead screws and ball screws require
 * the pitch in millimetres per revolution.
 */
export const axisDriveSchema = z
  .object({
    motion: axisMotionSchema,
    pitchMm: screwPitchMm.optional(),
  })
  .strict()
  .superRefine((axis, ctx) => {
    if (axis.motion === 'belt') {
      if (axis.pitchMm !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['pitchMm'],
          message: 'A belt axis has no screw pitch',
        });
      }
      return;
    }
    if (axis.pitchMm === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['pitchMm'],
        message: 'A lead screw or ball screw needs a pitch in millimetres',
      });
    }
  });

export const axisDrivesSchema = z
  .object({
    x: axisDriveSchema,
    y: axisDriveSchema,
    z: axisDriveSchema,
  })
  .strict();

export type AxisMotion = z.infer<typeof axisMotionSchema>;
export type AxisDrive = z.infer<typeof axisDriveSchema>;
export type AxisDrives = z.infer<typeof axisDrivesSchema>;

/** Cartesian default: belts on X and Y, 8 mm lead screw on Z. */
export function defaultAxisDrives(): AxisDrives {
  return {
    x: { motion: 'belt' },
    y: { motion: 'belt' },
    z: { motion: 'leadScrew', pitchMm: 8 },
  };
}

/**
 * Hardware envelope the design assistant and generator must respect.
 * `nozzleDiameterMm` is the FDM orifice. MSLA, CNC, and laser profiles still
 * carry a positive nominal value; pixel pitch lives in `xyResolutionMicrons`.
 * CNC and laser jobs do not read the nozzle or the resin pixel.
 * `axes` says which axes are belts and which are screws. It is filled with
 * {@link defaultAxisDrives} when an older profile omits it.
 * `materialShrinkagePercent` is 0 when an older profile omits it. Slice and
 * export grow the mesh by {@link shrinkageCompensation}. Clearance stays
 * in `clearanceToleranceMm`.
 * Resin exposure defaults apply when an older profile omits them.
 * `exposureTimeS` is the normal layer. Burn-in layers use
 * `burnInExposureTimeS`. Transition layers fade between those two.
 * Lift height and lift speed are for the resin time estimate.
 * Resin hollowing defaults off. When it is on, `resinShellThicknessMm` is the
 * shell, drain holes use `resinDrainHoleCount` and `resinDrainHoleDiameterMm`,
 * and `resinLatticeEnabled` fills the cavity with a resin strut lattice.
 * Those walls follow the XY pixel and the layer height, not the nozzle.
 * Mill fields (`toolDiameterMm`, `stepdownMm`, feed, plunge, safe Z, depth)
 * and laser fields (`laserPowerS`, `laserSpeedMmMin`, `laserMode`, `laserPasses`)
 * default when an older profile omits them. They are unused on FDM and MSLA.
 */
export const printerProfileSchema = z
  .object({
    id: resourceIdSchema,
    name: z.string().trim().min(1).max(120),
    kinematics: kinematicsSchema,
    buildVolumeMm: buildVolumeMmSchema,
    nozzleDiameterMm,
    minLayerHeightMm: layerHeightMm,
    maxLayerHeightMm: layerHeightMm,
    xyResolutionMicrons,
    materialType: z.string().trim().min(1).max(80),
    clearanceToleranceMm,
    materialShrinkagePercent,
    axes: axisDrivesSchema.default(defaultAxisDrives),
    printSpeedMmS: printSpeedMmS.default(60),
    hotendTempC: hotendTempC.default(210),
    bedTempC: bedTempC.default(60),
    exposureTimeS: exposureTimeS.default(3),
    burnInLayerCount: burnInLayerCount.default(5),
    burnInExposureTimeS: burnInExposureTimeS.default(30),
    transitionLayerCount: transitionLayerCount.default(6),
    liftHeightMm: liftHeightMm.default(6),
    liftSpeedMmS: liftSpeedMmS.default(2),
    antiAliasing: antiAliasingSchema.default('off'),
    resinHollowEnabled: z.boolean().default(false),
    resinShellThicknessMm: resinShellThicknessMm.default(2),
    resinDrainHoleCount: resinDrainHoleCount.default(0),
    resinDrainHoleDiameterMm: resinDrainHoleDiameterMm.default(3),
    resinLatticeEnabled: z.boolean().default(false),
    resinLatticeSpacingMm: resinLatticeSpacingMm.default(4),
    toolDiameterMm: toolDiameterMm.default(3.175),
    stepdownMm: stepdownMm.default(1),
    millFeedMmMin: millFeedMmMin.default(800),
    millPlungeMmMin: millPlungeMmMin.default(200),
    millSafeZMm: millSafeZMm.default(5),
    millDepthMm: millDepthMm.default(6),
    laserPowerS: laserPowerS.default(800),
    laserSpeedMmMin: laserSpeedMmMin.default(1200),
    laserMode: laserModeSchema.default('engrave'),
    laserPasses: laserPasses.default(1),
  })
  .strict()
  .superRefine((profile, ctx) => {
    if (profile.maxLayerHeightMm < profile.minLayerHeightMm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxLayerHeightMm'],
        message: 'maxLayerHeightMm must be greater than or equal to minLayerHeightMm',
      });
    }
    if (profile.kinematics === 'FDM' && profile.maxLayerHeightMm > profile.nozzleDiameterMm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxLayerHeightMm'],
        message: 'maxLayerHeightMm must not exceed nozzleDiameterMm for FDM printers',
      });
    }
  });

export type Kinematics = z.infer<typeof kinematicsSchema>;
export type BuildVolumeMm = z.infer<typeof buildVolumeMmSchema>;
export type PrinterProfile = z.infer<typeof printerProfileSchema>;
