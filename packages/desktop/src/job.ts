import type { Kinematics } from '@nodestudio/shared';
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

export function machinesForJob(job: MakerJob): JobMachineChoice[] {
  if (job === 'filament') {
    return [
      { id: defaultFdmProfile.id, name: 'Default FDM', detail: '220 × 220 × 250 mm, 0.4 mm nozzle' },
      { id: tallGantryProfile.id, name: 'Tall gantry', detail: '600 × 600 × 1500 mm, Z ball screw' },
      { id: 'custom', name: 'Custom', detail: 'Set the bed, then belt, lead screw, or ball screw on each axis' },
    ];
  }
  if (job === 'resin') {
    return [
      { id: defaultMslaProfile.id, name: 'Default MSLA', detail: '150 × 80 × 175 mm vat' },
      { id: 'custom', name: 'Custom', detail: 'Set the vat size for this resin printer' },
    ];
  }
  if (job === 'mill') {
    return [
      { id: defaultCncProfile.id, name: 'Default CNC mill', detail: '300 × 180 × 45 mm, 3.175 mm tool' },
      { id: 'custom', name: 'Custom', detail: 'Set the work area and axis drives' },
    ];
  }
  return [
    { id: defaultLaserProfile.id, name: 'Default laser', detail: '400 × 400 × 40 mm' },
    { id: 'custom', name: 'Custom', detail: 'Set the work area for this laser' },
  ];
}

export function libraryForJob(library: ProfileLibrary, job: MakerJob, machineId: string): ProfileLibrary {
  const kinematics = kinematicsForJob(job);
  const wanted = machineId === 'custom' ? defaultProfileIdForJob(job) : machineId;
  const match =
    library.profiles.find((profile) => profile.id === wanted && profile.kinematics === kinematics) ??
    library.profiles.find((profile) => profile.kinematics === kinematics);
  if (!match) return library;
  return {
    ...library,
    activeId: match.id,
    lastId: { ...library.lastId, [kinematics]: match.id },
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
    return `Sliced ${layerCount} resin layers. Export SL1 writes the printer file. Supports are not in this window yet.`;
  }
  if (job === 'mill') return 'Path is ready. Export G-code and run that file in your mill sender.';
  if (job === 'laser') return 'Path is ready. Export G-code and run that file on the laser.';
  return `Sliced ${layerCount} layers. Export G-code writes the print file.`;
}
