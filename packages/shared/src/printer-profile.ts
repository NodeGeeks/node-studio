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
    axes: axisDrivesSchema.default(defaultAxisDrives),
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
