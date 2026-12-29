import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { infillLoops, infillSpacingMm, localInfillPattern } from './infill.js';
import { planToGcode } from './gcode.js';
import { defaultFilamentSupports, planFilamentSlice } from './filament-supports.js';
import { pickSlicer, slicerArguments } from './sidecar.js';
import { planSlices } from './slice-plan.js';
import type { CompiledMesh } from '../geometry/mesh.js';

const box = {
  min: { x: -10, y: -5, z: 0 },
  max: { x: 10, y: 5, z: 2 },
};

function boxMesh(): CompiledMesh {
  const { min, max } = box;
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
    bounds: box,
  };
}

describe('filament infill', () => {
  it('spaces lines from density and the nozzle, and leaves resin without infill loops', () => {
    assert.ok(infillSpacingMm(15, 0.4) > infillSpacingMm(40, 0.4));
    assert.equal(Number.isFinite(infillSpacingMm(0, 0.4)), false);
    const sparse = infillLoops({ bounds: box, profile: defaultFdmProfile, layerIndex: 2, zMm: 0.6 });
    const dense = infillLoops({
      bounds: box,
      profile: { ...defaultFdmProfile, infillDensityPercent: 40 },
      layerIndex: 2,
      zMm: 0.6,
    });
    assert.ok(sparse.length > 0);
    assert.ok(dense.length > sparse.length);
    assert.equal(infillLoops({ bounds: box, profile: defaultMslaProfile, layerIndex: 0, zMm: 0.05 }).length, 0);
    const resinPlan = planSlices({ bounds: box, profile: defaultMslaProfile });
    assert.equal(resinPlan.layers[0]?.loops.length, 1);
  });

  it('draws each preset and a custom pattern on the local FDM plan', () => {
    const patterns = [
      'quarterCubic',
      'gyroid',
      'cubic',
      'octet',
      'triHexagon',
      'concentric',
      'cross',
      'grid',
      'cubicSubdivision',
      'cross3d',
      'triangle',
    ] as const;
    const signatures = new Set<string>();
    for (const infillPattern of patterns) {
      const profile = printerProfileSchema.parse({ ...defaultFdmProfile, infillPattern, infillDensityPercent: 20 });
      const plan = planSlices({ bounds: box, profile });
      assert.ok((plan.layers[0]?.loops.length ?? 0) > 1, infillPattern);
      assert.match(plan.note, /Infill 20%/);
      signatures.add(JSON.stringify(plan.layers[3]?.loops.slice(1, 4)));
    }
    assert.ok(signatures.size >= 6);
    const custom = printerProfileSchema.parse({
      ...defaultFdmProfile,
      infillPattern: 'custom',
      infillCustomPattern: 'wave-fill',
      infillDensityPercent: 25,
    });
    assert.equal(localInfillPattern(custom), 'custom');
    const named = printerProfileSchema.parse({
      ...defaultFdmProfile,
      infillPattern: 'custom',
      infillCustomPattern: 'Gyroid',
    });
    assert.equal(localInfillPattern(named), 'gyroid');
    const customPlan = planSlices({ bounds: box, profile: custom });
    assert.ok((customPlan.layers[0]?.loops.length ?? 0) > 1);
    assert.match(customPlan.note, /wave-fill/);
    const gcode = planToGcode(customPlan, custom);
    assert.match(gcode, /;TYPE:FILL/);
    assert.match(gcode, /Infill 25% wave-fill/);
  });

  it('passes density and pattern to OrcaSlicer and PrusaSlicer', () => {
    assert.equal(pickSlicer(() => false), null);
    const profile = printerProfileSchema.parse({
      ...defaultFdmProfile,
      infillDensityPercent: 30,
      infillPattern: 'gyroid',
    });
    const prusa = slicerArguments({
      kind: 'prusa',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: { x: 220, y: 220, z: 250 },
      infillDensityPercent: profile.infillDensityPercent,
      infillPattern: profile.infillPattern,
      infillCustomPattern: profile.infillCustomPattern,
    });
    assert.ok(prusa.includes('--fill-density'));
    assert.ok(prusa.includes('30%'));
    assert.ok(prusa.includes('--fill-pattern'));
    assert.ok(prusa.includes('gyroid'));
    const orca = slicerArguments({
      kind: 'orca',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: { x: 220, y: 220, z: 250 },
      infillDensityPercent: 12,
      infillPattern: 'custom',
      infillCustomPattern: 'lightning',
    });
    assert.ok(orca.includes('--sparse-infill-density'));
    assert.ok(orca.includes('12%'));
    assert.ok(orca.includes('--sparse-infill-pattern'));
    assert.ok(orca.includes('lightning'));
  });

  it('puts the same infill on the local filament slice that also draws supports', () => {
    const mesh = boxMesh();
    const sparse = planFilamentSlice({
      mesh,
      profile: defaultFdmProfile,
      supports: defaultFilamentSupports(defaultFdmProfile.nozzleDiameterMm),
    });
    const dense = planFilamentSlice({
      mesh,
      profile: { ...defaultFdmProfile, infillDensityPercent: 40, infillPattern: 'gyroid' },
      supports: defaultFilamentSupports(defaultFdmProfile.nozzleDiameterMm),
    });
    assert.ok((sparse.layers[3]?.loops.length ?? 0) > 1);
    assert.ok((dense.layers[3]?.loops.length ?? 0) > (sparse.layers[3]?.loops.length ?? 0));
    assert.match(dense.note, /Infill 40% Gyroid/);
    assert.match(dense.note, /supports are off/i);
    const gcode = planToGcode(dense, { ...defaultFdmProfile, infillDensityPercent: 40, infillPattern: 'gyroid' });
    assert.match(gcode, /;TYPE:FILL/);
  });
});
