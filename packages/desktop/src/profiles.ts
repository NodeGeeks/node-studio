import { printerProfileSchema, type Kinematics, type PrinterProfile } from '@nodestudio/shared';

/**
 * Local FDM default. The bed is 220 × 220 × 250 mm and the nozzle is 0.4 mm.
 * Wall warnings use 2 × nozzle diameter.
 */
export const defaultFdmProfile: PrinterProfile = printerProfileSchema.parse({
  id: 'local-fdm-default',
  name: 'Default FDM',
  kinematics: 'FDM',
  buildVolumeMm: { x: 220, y: 220, z: 250 },
  nozzleDiameterMm: 0.4,
  minLayerHeightMm: 0.12,
  maxLayerHeightMm: 0.28,
  xyResolutionMicrons: 100,
  materialType: 'PLA',
  clearanceToleranceMm: 0.2,
});

/**
 * Local MSLA default. The bed (vat) is 150 × 80 × 175 mm.
 * XY detail is 35 µm. `nozzleDiameterMm` is a nominal value required by the
 * shared schema; resin geometry does not use it.
 */
export const defaultMslaProfile: PrinterProfile = printerProfileSchema.parse({
  id: 'local-msla-default',
  name: 'Default MSLA',
  kinematics: 'MSLA',
  buildVolumeMm: { x: 150, y: 80, z: 175 },
  nozzleDiameterMm: 0.05,
  minLayerHeightMm: 0.01,
  maxLayerHeightMm: 0.05,
  xyResolutionMicrons: 35,
  materialType: 'Standard resin',
  clearanceToleranceMm: 0.15,
});

export const defaultProfiles: Record<Kinematics, PrinterProfile> = {
  FDM: defaultFdmProfile,
  MSLA: defaultMslaProfile,
};
