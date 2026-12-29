import { slicerInfillDensity, slicerInfillPattern, type PrinterProfile } from '@nodestudio/shared';
import {
  clampFilamentSupports,
  defaultFilamentSupports,
  type FilamentSupportSettings,
} from './filament-supports.js';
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
function prusaStyle(style: FilamentSupportSettings['style']): string {
  if (style === 'tree') return 'organic';
  if (style === 'snug') return 'snug';
  return 'grid';
}

function orcaStyle(style: FilamentSupportSettings['style']): { type: string; style: string } {
  if (style === 'tree') return { type: 'tree(auto)', style: 'organic' };
  if (style === 'snug') return { type: 'normal(auto)', style: 'snug' };
  return { type: 'normal(auto)', style: 'grid' };
}

/** Overhang stored from vertical. Prusa and Orca measure slope from horizontal. */
function slicerOverhangDeg(overhangFromVertical: number): string {
  return String(Math.round(Math.min(90, Math.max(0, 90 - overhangFromVertical))));
}

function supportArguments(kind: SlicerKind, settings: FilamentSupportSettings): string[] {
  if (kind === 'orca') {
    if (!settings.enabled) return ['--enable-support=0'];
    const mapped = orcaStyle(settings.style);
    return [
      '--enable-support=1',
      `--support-type=${mapped.type}`,
      `--support-style=${mapped.style}`,
      `--support-threshold-angle=${slicerOverhangDeg(settings.overhangDeg)}`,
      `--support-base-pattern-spacing=${numberArg(settings.spacingMm)}`,
      `--support-line-width=${numberArg(settings.thicknessMm)}`,
    ];
  }
  if (!settings.enabled) return ['--no-support-material'];
  return [
    '--support-material',
    `--support-material-style=${prusaStyle(settings.style)}`,
    `--support-material-spacing=${numberArg(settings.spacingMm)}`,
    `--support-material-threshold=${slicerOverhangDeg(settings.overhangDeg)}`,
    `--support-material-extrusion-width=${numberArg(settings.thicknessMm)}`,
  ];
}

export function slicerArguments(input: {
  kind: SlicerKind;
  stlPath: string;
  gcodePath: string;
  layerHeightMm: number;
  nozzleDiameterMm: number;
  buildVolumeMm: { x: number; y: number; z: number };
  supports?: FilamentSupportSettings;
  infillDensityPercent?: number;
  infillPattern?: PrinterProfile['infillPattern'];
  infillCustomPattern?: string;
}): string[] {
  const layer = numberArg(input.layerHeightMm);
  const nozzle = numberArg(input.nozzleDiameterMm);
  const { x, y, z } = input.buildVolumeMm;
  const bed = `0x0,${numberArg(x)}x0,${numberArg(x)}x${numberArg(y)},0x${numberArg(y)}`;
  const center = `${numberArg(x / 2)},${numberArg(y / 2)}`;
  const supports = clampFilamentSupports(
    input.supports ?? defaultFilamentSupports(input.nozzleDiameterMm),
    input.nozzleDiameterMm,
  );
  const supportArgs = supportArguments(input.kind, supports);
  const density = slicerInfillDensity(input.infillDensityPercent ?? 15);
  const pattern = slicerInfillPattern(input.kind, {
    infillPattern: input.infillPattern ?? 'grid',
    infillCustomPattern: input.infillCustomPattern ?? '',
  });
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
      '--sparse-infill-density',
      density,
      '--sparse-infill-pattern',
      pattern,
      ...supportArgs,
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
    '--fill-density',
    density,
    '--fill-pattern',
    pattern,
    ...supportArgs,
    '--output',
    input.gcodePath,
    input.stlPath,
  ];
}

export { defaultFilamentSupports };

export { slicerInstallHint };
