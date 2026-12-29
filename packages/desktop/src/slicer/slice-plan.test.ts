import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultFdmProfile, defaultMslaProfile, tallGantryProfile } from '../profiles.js';
import { parseGcodeLayers, planToGcode } from './gcode.js';
import { pickSlicer, shouldRunSlicer, slicerArguments } from './sidecar.js';
import { planSlices, sliceLayerHeightMm } from './slice-plan.js';

const box = {
  min: { x: -10, y: -5, z: 0 },
  max: { x: 10, y: 5, z: 2 },
};

describe('slice plan', () => {
  it('plans FDM layers inside the nozzle limit', () => {
    const height = sliceLayerHeightMm(defaultFdmProfile);
    assert.equal(height, 0.2);
    assert.ok(height <= defaultFdmProfile.nozzleDiameterMm);
    const plan = planSlices({ bounds: box, profile: defaultFdmProfile });
    assert.equal(plan.kinematics, 'FDM');
    assert.equal(plan.layers.length, 10);
    assert.equal(plan.layers[0]?.zMm, 0.2);
    assert.equal(plan.layers[9]?.zMm, 2);
    assert.equal(plan.layers[0]?.loops[0]?.length, 5);
    assert.match(plan.note, /OrcaSlicer/);
    assert.match(plan.note, /PrusaSlicer/);
  });

  it('plans MSLA layers from the resin height and ignores the nozzle', () => {
    const resin = { ...defaultMslaProfile, nozzleDiameterMm: 2.5, minLayerHeightMm: 0.05, maxLayerHeightMm: 0.05 };
    assert.equal(sliceLayerHeightMm(resin), 0.05);
    assert.ok(sliceLayerHeightMm(resin) < resin.nozzleDiameterMm);
    const plan = planSlices({ bounds: box, profile: resin });
    assert.equal(plan.layerHeightMm, 0.05);
    assert.equal(plan.layers.length, 40);
    assert.match(plan.note, /Resin has no nozzle/);
    assert.doesNotMatch(plan.note, /nozzle diameter/i);
    assert.equal(shouldRunSlicer(resin), false);
    assert.equal(shouldRunSlicer(defaultFdmProfile), true);
  });

  it('slices the tall gantry envelope without using its full 1500 mm as the part', () => {
    assert.equal(tallGantryProfile.buildVolumeMm.z, 1500);
    assert.equal(tallGantryProfile.axes.x.motion, 'ballScrew');
    assert.equal(tallGantryProfile.axes.x.pitchMm, 20);
    const plan = planSlices({ bounds: box, profile: tallGantryProfile });
    assert.equal(plan.layers.at(-1)?.zMm, 2);
    assert.ok(plan.layers.length < 20);
  });

  it('raises the layer height when the part would exceed the preview cap', () => {
    const plan = planSlices({
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 4, y: 4, z: 10 } },
      profile: defaultMslaProfile,
      maxLayers: 4,
    });
    assert.equal(plan.layers.length, 4);
    assert.match(plan.note, /raised/);
  });

  it('round-trips a local FDM plan through G-code', () => {
    const plan = planSlices({ bounds: box, profile: defaultFdmProfile });
    const gcode = planToGcode(plan, defaultFdmProfile);
    assert.match(gcode, /G1 /);
    assert.match(gcode, /M104 S210/);
    assert.match(gcode, /M140 S60/);
    assert.match(gcode, /F3600/);
    assert.doesNotMatch(gcode, /exposure seconds/);
    assert.doesNotMatch(gcode, /nozzle diameter/i);
    const parsed = parseGcodeLayers(gcode);
    assert.equal(parsed.layers.length, plan.layers.length);
    assert.equal(parsed.layers[0]?.zMm, 0.2);
    assert.equal(parsed.layers[0]?.loops[0]?.length, 5);
    const resin = planToGcode(planSlices({ bounds: box, profile: defaultMslaProfile }), defaultMslaProfile);
    assert.match(resin, /Resin has no nozzle/);
    assert.match(resin, /exposure seconds: 3/);
    assert.doesNotMatch(resin, /M104/);
    assert.doesNotMatch(resin, /M140/);
    assert.equal(parseGcodeLayers(resin).layers.length, 0);
  });

  it('parses a slicer toolpath and ignores travel moves', () => {
    const parsed = parseGcodeLayers(`
      G90
      ;LAYER:0
      G0 Z0.2
      G0 X0 Y0
      G1 X10 Y0 E0.1
      G1 X10 Y4 E0.2
      G0 X0 Y0
      ;LAYER:1
      G0 Z0.4
      G1 X1 Y1 E0.3
      G1 X2 Y1 E0.4
    `);
    assert.equal(parsed.layers.length, 2);
    assert.equal(parsed.layers[0]?.loops.length, 1);
    assert.equal(parsed.layers[0]?.loops[0]?.length, 3);
    assert.equal(parsed.layers[1]?.zMm, 0.4);
    assert.equal(parsed.source, 'gcode');
  });

  it('labels slicer support moves apart from the model toolpath', () => {
    const parsed = parseGcodeLayers(`
      G90
      ;LAYER:0
      ;TYPE:Perimeter
      G0 Z0.2
      G1 X10 Y0 E0.1
      G1 X10 Y4 E0.2
      ;TYPE:Support material
      G0 X0 Y0
      G1 X2 Y0 E0.3
      G1 X2 Y2 E0.4
    `);
    assert.equal(parsed.layers[0]?.loops.length, 1);
    assert.equal(parsed.layers[0]?.supportLoops?.length, 1);
  });
});

describe('slicer sidecar', () => {
  it('prefers OrcaSlicer and keeps the nozzle off the MSLA path', () => {
    assert.equal(pickSlicer(() => false), null);
    assert.deepEqual(pickSlicer((command) => command === 'prusa-slicer')?.kind, 'prusa');
    assert.deepEqual(pickSlicer((command) => command === 'orca-slicer' || command === 'prusa-slicer')?.kind, 'orca');
    const args = slicerArguments({
      kind: 'prusa',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: { x: 220, y: 220, z: 250 },
    });
    assert.ok(args.includes('--export-gcode'));
    assert.ok(args.includes('--nozzle-diameter'));
    assert.ok(args.includes('--no-support-material'));
    assert.ok(args.includes('--fill-density'));
    assert.ok(args.includes('--fill-pattern'));
    assert.equal(args.at(-1), '/tmp/part.stl');
    const orca = slicerArguments({
      kind: 'orca',
      stlPath: '/tmp/part.stl',
      gcodePath: '/tmp/part.gcode',
      layerHeightMm: 0.2,
      nozzleDiameterMm: 0.4,
      buildVolumeMm: tallGantryProfile.buildVolumeMm,
    });
    assert.deepEqual(orca.slice(0, 2), ['--slice', '0']);
    assert.ok(orca.includes('1500'));
    assert.ok(orca.includes('--sparse-infill-density'));
    assert.ok(orca.includes('--sparse-infill-pattern'));
    assert.ok(orca.includes('--enable-support=0'));
    assert.equal(orca.includes('--output'), false);
  });
});
