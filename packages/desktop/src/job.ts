import type { Kinematics } from '@nodestudio/shared';
import { catalogProfile, customMachineId } from './catalog.js';
import {
  defaultCncProfile,
  defaultFdmProfile,
  defaultLaserProfile,
  defaultMslaProfile,
  tallGantryProfile,
  type ProfileLibrary,
} from './profiles.js';

/** Hobby job chosen on first open. Print splits into filament and resin. */
export type MakerJob = 'filament' | 'resin' | 'mill' | 'laser';

export const makerJobs: readonly MakerJob[] = ['filament', 'resin', 'mill', 'laser'];

export function isMakerJob(value: unknown): value is MakerJob {
  return value === 'filament' || value === 'resin' || value === 'mill' || value === 'laser';
}

export function jobFromKinematics(kinematics: Kinematics): MakerJob {
  if (kinematics === 'MSLA') return 'resin';
  if (kinematics === 'CNC') return 'mill';
  if (kinematics === 'LASER') return 'laser';
  return 'filament';
}

export function kinematicsForJob(job: MakerJob): Kinematics {
  if (job === 'resin') return 'MSLA';
  if (job === 'mill') return 'CNC';
  if (job === 'laser') return 'LASER';
  return 'FDM';
}

export function jobLabel(job: MakerJob): string {
  if (job === 'filament') return 'Filament print';
  if (job === 'resin') return 'Resin print';
  if (job === 'mill') return 'Mill';
  return 'Laser';
}

export function defaultProfileIdForJob(job: MakerJob): string {
  if (job === 'resin') return defaultMslaProfile.id;
  if (job === 'mill') return defaultCncProfile.id;
  if (job === 'laser') return defaultLaserProfile.id;
  return defaultFdmProfile.id;
}

export interface JobMachineChoice {
  id: string;
  name: string;
  detail: string;
}

/** Custom machines stay on the first-run path after brand and model. */
export function customChoicesForJob(job: MakerJob): JobMachineChoice[] {
  if (job === 'filament') {
    return [
      { id: tallGantryProfile.id, name: 'Tall gantry', detail: '600 × 600 × 1500 mm, Z ball screw' },
      { id: customMachineId, name: 'Custom machine', detail: 'Set the bed, then belt, lead screw, or ball screw on each axis' },
    ];
  }
  if (job === 'resin') {
    return [{ id: customMachineId, name: 'Custom machine', detail: 'Set the vat size for this resin printer' }];
  }
  if (job === 'mill') {
    return [{ id: customMachineId, name: 'Custom machine', detail: 'Set the work area and axis drives' }];
  }
  return [{ id: customMachineId, name: 'Custom machine', detail: 'Set the work area for this laser' }];
}

function profileForMachine(library: ProfileLibrary, job: MakerJob, machineId: string) {
  const kinematics = kinematicsForJob(job);
  if (machineId === customMachineId) {
    const fallbackId = defaultProfileIdForJob(job);
    return (
      library.profiles.find((profile) => profile.id === fallbackId && profile.kinematics === kinematics) ??
      library.profiles.find((profile) => profile.kinematics === kinematics) ??
      catalogProfile(fallbackId)
    );
  }
  return (
    catalogProfile(machineId) ??
    library.profiles.find((profile) => profile.id === machineId && profile.kinematics === kinematics)
  );
}

export function libraryForJob(library: ProfileLibrary, job: MakerJob, machineId: string): ProfileLibrary {
  const kinematics = kinematicsForJob(job);
  const wanted = profileForMachine(library, job, machineId);
  if (!wanted || wanted.kinematics !== kinematics) return library;
  const existing = library.profiles.find((profile) => profile.id === wanted.id);
  const profiles = existing ? library.profiles : [...library.profiles, wanted];
  const active = existing ?? wanted;
  return {
    ...library,
    profiles,
    activeId: active.id,
    lastId: { ...library.lastId, [kinematics]: active.id },
  };
}

export function meshyHint(job: MakerJob, advanced: boolean, technical: string): string {
  if (advanced) return technical;
  if (job === 'filament') return 'Describe a filament part.';
  if (job === 'resin') return 'Describe a resin part.';
  if (job === 'mill') return 'Describe a milled part.';
  return 'Describe a laser part.';
}

export function plainSliceNote(job: MakerJob, layerCount: number): string {
  if (job === 'resin') {
    return `Sliced ${layerCount} resin layers, including supports when they were generated. Export SL1 writes the printer file. Hollow, drain holes, and a lattice show in the layer preview when those are on.`;
  }
  if (job === 'mill') return 'Path is ready. Export G-code and run that file in your mill sender.';
  if (job === 'laser') return 'Path is ready. Export G-code and run that file on the laser.';
  return `Sliced ${layerCount} layers. Export G-code writes the print file. Filament supports, when on, draw apart from the model.`;
}
