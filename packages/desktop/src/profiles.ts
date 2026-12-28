import { printerProfileSchema, type Kinematics, type PrinterProfile } from '@nodestudio/shared';
import { z } from 'zod';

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
  exposureTimeS: 3,
  burnInLayerCount: 5,
  burnInExposureTimeS: 30,
  transitionLayerCount: 6,
  liftHeightMm: 6,
  liftSpeedMmS: 2,
  antiAliasing: 'off',
});

/**
 * Local CNC mill. Work area is 300 × 180 × 45 mm. The 3.175 mm tool is a
 * 1/8 inch end mill. Nozzle and resin fields stay at unused nominal values.
 */
export const defaultCncProfile: PrinterProfile = printerProfileSchema.parse({
  id: 'local-cnc-default',
  name: 'Default CNC mill',
  kinematics: 'CNC',
  buildVolumeMm: { x: 300, y: 180, z: 45 },
  nozzleDiameterMm: 0.4,
  minLayerHeightMm: 0.1,
  maxLayerHeightMm: 1,
  xyResolutionMicrons: 100,
  materialType: 'Plywood',
  clearanceToleranceMm: 0.1,
  axes: {
    x: { motion: 'leadScrew', pitchMm: 4 },
    y: { motion: 'leadScrew', pitchMm: 4 },
    z: { motion: 'leadScrew', pitchMm: 2 },
  },
  toolDiameterMm: 3.175,
  stepdownMm: 1,
  millFeedMmMin: 800,
  millPlungeMmMin: 200,
  millSafeZMm: 5,
  millDepthMm: 6,
});

/**
 * Local laser engraver. Work area is 400 × 400 × 40 mm. Power is the GRBL
 * S value. Nozzle and resin fields stay at unused nominal values.
 */
export const defaultLaserProfile: PrinterProfile = printerProfileSchema.parse({
  id: 'local-laser-default',
  name: 'Default laser',
  kinematics: 'LASER',
  buildVolumeMm: { x: 400, y: 400, z: 40 },
  nozzleDiameterMm: 0.4,
  minLayerHeightMm: 0.1,
  maxLayerHeightMm: 1,
  xyResolutionMicrons: 100,
  materialType: 'Plywood',
  clearanceToleranceMm: 0.1,
  axes: {
    x: { motion: 'belt' },
    y: { motion: 'belt' },
    z: { motion: 'leadScrew', pitchMm: 2 },
  },
  laserPowerS: 800,
  laserSpeedMmMin: 1200,
  laserMode: 'engrave',
  laserPasses: 1,
});

export const defaultProfiles: Record<Kinematics, PrinterProfile> = {
  FDM: defaultFdmProfile,
  MSLA: defaultMslaProfile,
  CNC: defaultCncProfile,
  LASER: defaultLaserProfile,
};

const kinematicsOrder: readonly Kinematics[] = ['FDM', 'MSLA', 'CNC', 'LASER'];

/**
 * Custom machine: XY gantry, 1500 mm of Z travel on a linear bearing,
 * and a high-speed 20 mm ball screw on the gantry (X). Y stays a belt.
 * The bearing is the guide. The drive is the ball screw recorded here.
 */
export const tallGantryProfile: PrinterProfile = printerProfileSchema.parse({
  id: 'tall-gantry',
  name: 'Tall gantry',
  kinematics: 'FDM',
  buildVolumeMm: { x: 600, y: 600, z: 1500 },
  nozzleDiameterMm: 0.6,
  minLayerHeightMm: 0.16,
  maxLayerHeightMm: 0.4,
  xyResolutionMicrons: 200,
  materialType: 'PETG',
  clearanceToleranceMm: 0.3,
  axes: {
    x: { motion: 'ballScrew', pitchMm: 20 },
    y: { motion: 'belt' },
    z: { motion: 'ballScrew', pitchMm: 10 },
  },
});

export interface ProfileLibrary {
  version: 1;
  profiles: PrinterProfile[];
  activeId: string;
  lastId: Partial<Record<Kinematics, string>>;
}

const librarySchema = z
  .object({
    version: z.literal(1),
    profiles: z.array(printerProfileSchema).min(1).max(256),
    activeId: z.string(),
    lastId: z
      .object({
        FDM: z.string().optional(),
        MSLA: z.string().optional(),
        CNC: z.string().optional(),
        LASER: z.string().optional(),
      })
      .strict(),
  })
  .strict();

export function seedLibrary(): ProfileLibrary {
  return {
    version: 1,
    profiles: [defaultFdmProfile, tallGantryProfile, defaultMslaProfile, defaultCncProfile, defaultLaserProfile],
    activeId: defaultFdmProfile.id,
    lastId: {
      FDM: defaultFdmProfile.id,
      MSLA: defaultMslaProfile.id,
      CNC: defaultCncProfile.id,
      LASER: defaultLaserProfile.id,
    },
  };
}

/** Older saved libraries gain the mill and the laser beside the printers. */
function withShopMachines(profiles: PrinterProfile[]): PrinterProfile[] {
  const next = [...profiles];
  if (next.length < 256 && !next.some((profile) => profile.kinematics === 'CNC')) next.push(defaultCncProfile);
  if (next.length < 256 && !next.some((profile) => profile.kinematics === 'LASER')) next.push(defaultLaserProfile);
  return next;
}

export function activeProfile(library: ProfileLibrary): PrinterProfile {
  return library.profiles.find((profile) => profile.id === library.activeId) ?? library.profiles[0] ?? defaultFdmProfile;
}

function remember(library: ProfileLibrary, profile: PrinterProfile): ProfileLibrary['lastId'] {
  return { ...library.lastId, [profile.kinematics]: profile.id };
}

export function replaceActive(library: ProfileLibrary, profile: PrinterProfile): ProfileLibrary {
  const profiles = library.profiles.some((item) => item.id === profile.id)
    ? library.profiles.map((item) => (item.id === profile.id ? profile : item))
    : [...library.profiles, profile];
  return {
    version: 1,
    profiles,
    activeId: profile.id,
    lastId: remember(library, profile),
  };
}

export function selectProfile(library: ProfileLibrary, id: string): ProfileLibrary {
  const profile = library.profiles.find((item) => item.id === id);
  if (!profile) return library;
  return { ...library, activeId: profile.id, lastId: remember(library, profile) };
}

export function selectKinematics(library: ProfileLibrary, kinematics: Kinematics): ProfileLibrary {
  const active = activeProfile(library);
  if (active.kinematics === kinematics) return library;
  const remembered = library.lastId[kinematics];
  const match =
    library.profiles.find((profile) => profile.id === remembered && profile.kinematics === kinematics) ??
    library.profiles.find((profile) => profile.kinematics === kinematics);
  const next = match ?? defaultProfiles[kinematics];
  const profiles = library.profiles.some((profile) => profile.id === next.id)
    ? library.profiles
    : [...library.profiles, next];
  return {
    version: 1,
    profiles,
    activeId: next.id,
    lastId: { ...remember(library, active), [kinematics]: next.id },
  };
}

export function duplicateActive(library: ProfileLibrary, id: string): ProfileLibrary {
  const active = activeProfile(library);
  const copy = printerProfileSchema.parse({
    ...active,
    id,
    name: `Copy of ${active.name}`.slice(0, 120),
  });
  return replaceActive(library, copy);
}

export function removeProfile(library: ProfileLibrary, id: string): ProfileLibrary {
  if (library.profiles.length < 2) return library;
  const profiles = library.profiles.filter((profile) => profile.id !== id);
  if (profiles.length === library.profiles.length) return library;
  const active = profiles.find((profile) => profile.id === library.activeId) ?? profiles[0] ?? defaultFdmProfile;
  const lastId: ProfileLibrary['lastId'] = {};
  for (const kinematics of kinematicsOrder) {
    const remembered = library.lastId[kinematics];
    const stillThere =
      profiles.find((profile) => profile.id === remembered && profile.kinematics === kinematics) ??
      profiles.find((profile) => profile.kinematics === kinematics);
    if (stillThere) lastId[kinematics] = stillThere.id;
  }
  return { version: 1, profiles, activeId: active.id, lastId };
}

export function parseLibrary(raw: unknown): ProfileLibrary {
  const parsed = librarySchema.safeParse(raw);
  if (!parsed.success) return seedLibrary();
  const profiles = withShopMachines(parsed.data.profiles);
  const active = profiles.find((profile) => profile.id === parsed.data.activeId) ?? profiles[0];
  if (!active) return seedLibrary();
  const lastId = { ...parsed.data.lastId };
  if (!lastId.CNC && profiles.some((profile) => profile.id === defaultCncProfile.id)) lastId.CNC = defaultCncProfile.id;
  if (!lastId.LASER && profiles.some((profile) => profile.id === defaultLaserProfile.id)) {
    lastId.LASER = defaultLaserProfile.id;
  }
  return {
    version: 1,
    profiles,
    activeId: active.id,
    lastId,
  };
}
