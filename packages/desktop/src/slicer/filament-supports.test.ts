import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CompiledMesh } from '../geometry/mesh.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { parseGcodeLayers, planToGcode } from './gcode.js';
import {
  defaultFilamentSupports,
  planFilamentSlice,
  type FilamentSupportSettings,
} from './filament-supports.js';
import { pickSlicer, slicerArguments } from './sidecar.js';
import { planSlices } from './slice-plan.js';

function boxMesh(
  min: { x: number; y: number; z: number },
  max: { x: number; y: number; z: number },
): CompiledMesh {
  const positions = new Float32Array([
    min.x, min.y, min.z, max.x, min.y, min.z, max.x, max.y, min.z, min.x, max.y, min.z,
    min.x, min.y, max.z, max.x, min.y, max.z, max.x, max.y, max.z, min.x, max.y, max.z,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 6, 2, 3, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
  ]);
  return {
    positions,
    indices,
    triangleCount: 12,
    volumeMm3: (max.x - min.x) * (max.y - min.y) * (max.z - min.z),
    bounds: { min, max },
  };
}

function mergeMeshes(parts: CompiledMesh[]): CompiledMesh {
  const positions: number[] = [];
  const indices: number[] = [];
  let vertex = 0;
  let volume = 0;
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const part of parts) {
    positions.push(...part.positions);
    for (const index of part.indices) indices.push(index + vertex);
    vertex += part.positions.length / 3;
    volume += part.volumeMm3;
    min.x = Math.min(min.x, part.bounds.min.x);
    min.y = Math.min(min.y, part.bounds.min.y);
    min.z = Math.min(min.z, part.bounds.min.z);
    max.x = Math.max(max.x, part.bounds.max.x);
    max.y = Math.max(max.y, part.bounds.max.y);
    max.z = Math.max(max.z, part.bounds.max.z);
  }
  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    triangleCount: indices.length / 3,
    volumeMm3: volume,
    bounds: { min, max },
  };
}

/** Stem on the bed with a wider roof, so the roof edges need filament supports. */
function overhangMesh(): CompiledMesh {
  return mergeMeshes([
    boxMesh({ x: -4, y: -4, z: 0 }, { x: 4, y: 4, z: 6 }),
    boxMesh({ x: -12, y: -4, z: 6 }, { x: 12, y: 4, z: 8 }),
  ]);
}

function supportCount(plan: { layers: Array<{ supportLoops?: unknown[] }> }): number {
  return plan.layers.reduce((sum, layer) => sum + (layer.supportLoops?.length ?? 0), 0);
}

describe('filament supports', () => {
  it('defaults thickness to the nozzle and stays off until asked', () => {
    const settings = defaultFilamentSupports(defaultFdmProfile.nozzleDiameterMm);
    assert.equal(settings.enabled, false);
    assert.equal(settings.thicknessMm, defaultFdmProfile.nozzleDiameterMm);
    assert.equal(settings.overhangDeg, 45);
    const plan = planFilamentSlice({
      mesh: overhangMesh(),
      profile: defaultFdmProfile,
      supports: settings,
    });
    assert.equal(supportCount(plan), 0);
    assert.match(plan.note, /supports are off/i);
    assert.ok(plan.layers[0]?.loops.length);
    assert.notEqual(plan.layers[0]?.loops[0]?.length, 5);
  });

  it('builds filament supports under an overhang from nozzle width and layer height', () => {
    const supports: FilamentSupportSettings = {
      ...defaultFilamentSupports(0.4),
      enabled: true,
      style: 'grid',
      spacingMm: 2.5,
    };
    const plan = planFilamentSlice({ mesh: overhangMesh(), profile: defaultFdmProfile, supports });
    assert.ok(supportCount(plan) > 0);
    assert.match(plan.note, /0\.4 mm nozzle/);
    assert.match(plan.note, /0\.2 mm layers/);
    assert.doesNotMatch(plan.note, /tip penetration|resin tip/i);
    const gcode = planToGcode(plan, defaultFdmProfile);
    assert.match(gcode, /;TYPE:Support/);
    const parsed = parseGcodeLayers(gcode);
    assert.ok(parsed.layers.some((layer) => (layer.supportLoops?.length ?? 0) > 0));
    assert.ok(parsed.layers.some((layer) => layer.loops.length > 0));
  });

  it('changes support beads when style or spacing changes', () => {
    const base = { ...defaultFilamentSupports(0.4), enabled: true };
    const grid = planFilamentSlice({
      mesh: overhangMesh(),
      profile: defaultFdmProfile,
      supports: { ...base, style: 'grid', spacingMm: 1.2 },
    });
    const wide = planFilamentSlice({
      mesh: overhangMesh(),
      profile: defaultFdmProfile,
      supports: { ...base, style: 'grid', spacingMm: 4 },
    });
    const tree = planFilamentSlice({
      mesh: overhangMesh(),
      profile: defaultFdmProfile,
      supports: { ...base, style: 'tree', spacingMm: 1.2 },
    });
    assert.ok(supportCount(grid) > supportCount(wide));
    assert.notEqual(supportCount(tree), supportCount(grid));
    assert.match(tree.note, /tree/);
  });

  it('does not apply filament supports to a resin slice plan', () => {
    const resin = planSlices({
      bounds: { min: { x: -10, y: -5, z: 0 }, max: { x: 10, y: 5, z: 2 } },
      profile: defaultMslaProfile,
    });
    assert.equal(resin.layers[0]?.supportLoops, undefined);
    assert.match(resin.note, /Resin has no nozzle/);
  });
});

describe('slicer support flags', () => {
  it('passes support on, style, spacing, overhang, and thickness to each CLI', () => {
    assert.equal(pickSlicer(() => false), null);
    const supports: FilamentSupportSettings = {
      enabled: true,
      style: 'tree',
      spacingMm: 3,
      overhangDeg: 45,
      thicknessMm: 0.4,
    };
    const prusa = slicerArguments({
      kind: 'prusa',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: { x: 220, y: 220, z: 250 },
      supports,
    });
    assert.ok(prusa.includes('--support-material'));
    assert.ok(prusa.includes('--support-material-style=organic'));
    assert.ok(prusa.includes('--support-material-spacing=3'));
    assert.ok(prusa.includes('--support-material-threshold=45'));
    assert.ok(prusa.includes('--support-material-extrusion-width=0.4'));
    const orca = slicerArguments({
      kind: 'orca',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: { x: 220, y: 220, z: 250 },
      supports: { ...supports, style: 'snug', enabled: true },
    });
    assert.ok(orca.includes('--enable-support=1'));
    assert.ok(orca.includes('--support-style=snug'));
    assert.ok(orca.includes('--support-base-pattern-spacing=3'));
    assert.ok(orca.includes('--support-line-width=0.4'));
    const off = slicerArguments({
      kind: 'prusa',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: { x: 220, y: 220, z: 250 },
      supports: { ...supports, enabled: false },
    });
    assert.ok(off.includes('--no-support-material'));
  });
});
