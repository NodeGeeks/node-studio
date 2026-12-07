import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { shouldRunSlicer } from './sidecar.js';
import { planSlices } from './slice-plan.js';
import { resinSliceToText, sliceResin } from './resin-slice.js';

function box(width: number, depth: number, height: number): CompiledMesh {
  const x0 = -width / 2;
  const x1 = width / 2;
  const y0 = -depth / 2;
  const y1 = depth / 2;
  return {
    positions: new Float32Array([
      x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0, x0, y0, height, x1, y0, height, x1, y1, height, x0, y1, height,
    ]),
    indices: new Uint32Array([
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
    ]),
    triangleCount: 12,
    volumeMm3: width * depth * height,
    bounds: { min: { x: x0, y: y0, z: 0 }, max: { x: x1, y: y1, z: height } },
  };
}

function taper(): CompiledMesh {
  return {
    positions: new Float32Array([0, 0, 0, 20, 0, 0, 0, 20, 0, 10, 10, 20]),
    indices: new Uint32Array([0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3]),
    triangleCount: 4,
    volumeMm3: 1,
    bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 20 } },
  };
}

const resin = printerProfileSchema.parse({
  ...defaultMslaProfile,
  minLayerHeightMm: 0.05,
  maxLayerHeightMm: 0.05,
  exposureTimeS: 7.5,
});

describe('MSLA resin slice', () => {
  it('builds layer images at the resin exposure time and skips the FDM slicer', () => {
    const slice = sliceResin({ mesh: box(10, 10, 1), profile: resin, bed: { x: 40, y: 40 } });
    assert.equal(shouldRunSlicer(resin), false);
    assert.equal(shouldRunSlicer(defaultFdmProfile), true);
    assert.equal(slice.layerHeightMm, 0.05);
    assert.equal(slice.layers.length, 20);
    assert.equal(slice.exposureTimeS, 7.5);
    assert.ok(slice.layers.every((layer) => layer.exposureTimeS === 7.5));
    const middle = slice.layers[9];
    assert.ok(middle);
    assert.ok(middle.filledPixels > 20);
    assert.ok(middle.width > 8 && middle.height > 8);
    const centerX = Math.floor(middle.width / 2);
    const centerY = Math.floor(middle.height / 2);
    assert.equal(middle.rgba[(centerY * middle.width + centerX) * 4], 122);
    const corner = (middle.rgba[1 * middle.width * 4] ?? 0) + (middle.rgba[1 * middle.width * 4 + 1] ?? 0);
    assert.ok(corner < 200);
    assert.match(slice.note, /7\.5 s/);
    assert.match(slice.note, /no nozzle/);
    assert.match(slice.note, /not sent to Moonraker/);
    assert.doesNotMatch(slice.note, /nozzle diameter/i);
    assert.equal(slice.plan.layers.every((layer) => layer.loops.length === 0), true);
    const text = resinSliceToText(slice);
    assert.match(text, /exposure seconds: 7.5/);
    assert.match(text, /LAYER:0 z=0.050 exposure=7.5 filled=/);
    assert.doesNotMatch(text, /\nG1 /);
    assert.doesNotMatch(text, /M104|M140/);
    const fdm = planSlices({
      bounds: box(10, 10, 1).bounds,
      profile: defaultFdmProfile,
    });
    assert.equal(fdm.kinematics, 'FDM');
    assert.ok((fdm.layers[0]?.loops[0]?.length ?? 0) > 0);
  });

  it('shows a smaller picture near the top of a taper than at the base', () => {
    const tall = printerProfileSchema.parse({
      ...defaultMslaProfile,
      minLayerHeightMm: 2,
      maxLayerHeightMm: 2,
      exposureTimeS: 3,
    });
    const slice = sliceResin({ mesh: taper(), profile: tall, bed: { x: 40, y: 40 } });
    const base = slice.layers.find((layer) => layer.zMm === 2);
    const top = slice.layers.find((layer) => layer.zMm === 16);
    assert.ok(base && top);
    assert.ok(base.filledPixels > top.filledPixels);
    assert.ok(top.filledPixels > 0);
  });
});
