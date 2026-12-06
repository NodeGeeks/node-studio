import type { PrinterProfile } from '@nodestudio/shared';
import { slicerInstallHint } from './slice-plan.js';

export type SlicerKind = 'orca' | 'prusa';

export interface SlicerCommand {
  kind: SlicerKind;
  /** Absolute path, or a PATH name when the lookup has not resolved it yet. */
  command: string;
}

/** OrcaSlicer first, then PrusaSlicer. Windows console builds use the console name. */
export const slicerCandidates: readonly SlicerCommand[] = [
  { kind: 'orca', command: 'orca-slicer' },
  { kind: 'orca', command: 'OrcaSlicer' },
  { kind: 'prusa', command: 'prusa-slicer' },
  { kind: 'prusa', command: 'prusa-slicer-console' },
];

export function pickSlicer(exists: (command: string) => boolean): SlicerCommand | null {
  return slicerCandidates.find((candidate) => exists(candidate.command)) ?? null;
}

export function shouldRunSlicer(profile: PrinterProfile): boolean {
  return profile.kinematics === 'FDM';
}

function numberArg(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/**
 * FDM-only arguments. OrcaSlicer slices every plate with `--slice 0` and writes
 * `plate_1.gcode` in the working directory. PrusaSlicer writes `--output`.
 * Neither invocation is used for MSLA.
 */
export function slicerArguments(input: {
  kind: SlicerKind;
  stlPath: string;
  gcodePath: string;
  layerHeightMm: number;
  nozzleDiameterMm: number;
  buildVolumeMm: { x: number; y: number; z: number };
}): string[] {
  const layer = numberArg(input.layerHeightMm);
  const nozzle = numberArg(input.nozzleDiameterMm);
  const { x, y, z } = input.buildVolumeMm;
  const bed = `0x0,${numberArg(x)}x0,${numberArg(x)}x${numberArg(y)},0x${numberArg(y)}`;
  const center = `${numberArg(x / 2)},${numberArg(y / 2)}`;
  if (input.kind === 'orca') {
    return [
      '--slice',
      '0',
      '--printer-technology',
      'FFF',
      '--layer-height',
      layer,
      '--nozzle-diameter',
      nozzle,
      '--bed-shape',
      bed,
      '--max-print-height',
      numberArg(z),
      '--center',
      center,
      input.stlPath,
    ];
  }
  return [
    '--export-gcode',
    '--printer-technology',
    'FFF',
    '--layer-height',
    layer,
    '--nozzle-diameter',
    nozzle,
    '--bed-shape',
    bed,
    '--max-print-height',
    numberArg(z),
    '--center',
    center,
    '--output',
    input.gcodePath,
    input.stlPath,
  ];
}

export { slicerInstallHint };
