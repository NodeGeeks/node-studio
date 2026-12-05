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

/**
 * Hardware envelope the design assistant and generator must respect.
 * `nozzleDiameterMm` is the FDM orifice. MSLA profiles still carry a positive
 * nominal value; pixel pitch lives in `xyResolutionMicrons`.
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
