import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import type { PrinterProfile } from '@nodestudio/shared';
import type { SliceMeshResult } from '../src/node-studio-api';
import { parseFilamentSupports, type FilamentSupportSettings } from '../src/slicer/filament-supports';
import { pickSlicer, shouldRunSlicer, slicerArguments, slicerCandidates, slicerInstallHint } from '../src/slicer/sidecar';
import { sliceLayerHeightMm } from '../src/slicer/slice-plan';

const gcodeByteLimit = 32 * 1024 * 1024;

async function commandsOnPath(): Promise<Set<string>> {
  const found = new Set<string>();
  const dirs = (process.env['PATH'] ?? '').split(delimiter).filter((dir) => dir.length > 0);
  for (const candidate of slicerCandidates) {
    for (const dir of dirs) {
      try {
        await access(join(dir, candidate.command), constants.X_OK);
        found.add(candidate.command);
        break;
      } catch {
        // Try the next directory.
      }
    }
  }
  return found;
}

async function which(command: string): Promise<string | null> {
  const dirs = (process.env['PATH'] ?? '').split(delimiter).filter((dir) => dir.length > 0);
  for (const dir of dirs) {
    const full = join(dir, command);
    try {
      await access(full, constants.X_OK);
      return full;
    } catch {
      // Next directory.
    }
  }
  return null;
}

function run(command: string, args: string[], cwd: string): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, shell: false, windowsHide: true });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
    }, 90_000);
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < 4_000) stderr += chunk.slice(0, 4_000 - stderr.length);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: 1, stderr: error.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stderr: stderr.trim() });
    });
  });
}

async function findGcode(dir: string): Promise<string | null> {
  const names = await readdir(dir);
  const match = names.find((name) => name.toLowerCase().endsWith('.gcode'));
  return match ? join(dir, match) : null;
}

export async function sliceWithSidecar(
  stl: Uint8Array,
  profile: PrinterProfile,
  supports?: FilamentSupportSettings,
): Promise<SliceMeshResult> {
  if (!shouldRunSlicer(profile)) {
    return {
      slicer: null,
      gcode: null,
      hint:
        profile.kinematics === 'MSLA'
          ? 'MSLA layer plan. Resin has no nozzle, so this does not call the FDM G-code slicer.'
          : 'This machine is not an FDM printer, so the FDM G-code slicer is not called.',
      error: null,
    };
  }
  const available = await commandsOnPath();
  const picked = pickSlicer((command) => available.has(command));
  if (!picked) {
    return { slicer: null, gcode: null, hint: slicerInstallHint, error: null };
  }
  const command = await which(picked.command);
  if (!command) {
    return { slicer: null, gcode: null, hint: slicerInstallHint, error: null };
  }
  const dir = await mkdtemp(join(tmpdir(), 'nodestudio-slice-'));
  try {
    const stlPath = join(dir, 'part.stl');
    const gcodePath = join(dir, 'part.gcode');
    await writeFile(stlPath, stl);
    const args = slicerArguments({
      kind: picked.kind,
      stlPath,
      gcodePath,
      layerHeightMm: sliceLayerHeightMm(profile),
      nozzleDiameterMm: profile.nozzleDiameterMm,
      buildVolumeMm: profile.buildVolumeMm,
      supports: parseFilamentSupports(supports, profile.nozzleDiameterMm),
      infillDensityPercent: profile.infillDensityPercent,
      infillPattern: profile.infillPattern,
      infillCustomPattern: profile.infillCustomPattern,
    });
    const result = await run(command, args, dir);
    const output = picked.kind === 'prusa' ? gcodePath : await findGcode(dir);
    if (result.code !== 0 || !output) {
      const detail = result.stderr || `${picked.kind === 'orca' ? 'OrcaSlicer' : 'PrusaSlicer'} exited ${result.code}.`;
      return { slicer: picked.kind, gcode: null, hint: slicerInstallHint, error: detail };
    }
    const gcode = await readFile(output, 'utf8');
    if (gcode.length === 0 || gcode.length > gcodeByteLimit) {
      return { slicer: picked.kind, gcode: null, hint: null, error: 'Slicer G-code was empty or larger than 32 MB.' };
    }
    return { slicer: picked.kind, gcode, hint: null, error: null };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
