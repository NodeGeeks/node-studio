import { z } from 'zod';
import { positiveLengthMm, resourceIdSchema } from './units.js';

export const kinematicsSchema = z.enum(['FDM', 'MSLA']);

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
} {
  return { printSpeedMmS: 60, hotendTempC: 210, bedTempC: 60, exposureTimeS: 3 };
}

/**
 * Which print settings the window should show.
 * FDM gets speed and heat. Resin gets exposure time. The other process stays hidden.
 */
export function visiblePrintSettings(kinematics: Kinematics): {
  speed: boolean;
  hotend: boolean;
  bed: boolean;
  exposure: boolean;
} {
  if (kinematics === 'MSLA') return { speed: false, hotend: false, bed: false, exposure: true };
  return { speed: true, hotend: true, bed: true, exposure: false };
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
 * `nozzleDiameterMm` is the FDM orifice. MSLA profiles still carry a positive
 * nominal value; pixel pitch lives in `xyResolutionMicrons`.
 * `axes` says which axes are belts and which are screws. It is filled with
 * {@link defaultAxisDrives} when an older profile omits it.
 * `materialShrinkagePercent` is 0 when an older profile omits it. Slice and
 * export grow the mesh by {@link shrinkageCompensation}. Clearance stays
 * in `clearanceToleranceMm`.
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
