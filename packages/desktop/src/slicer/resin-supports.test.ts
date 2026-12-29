import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { rasterizeMask } from './layer-image.js';
import {
  addManualSupportBridge,
  defaultResinSupportSettings,
  generateResinSupports,
  paintResinSupports,
  resinSupportFloorMm,
  settingsForStyle,
  supportRadiusAtZ,
} from './resin-supports.js';
import { sliceResin } from './resin-slice.js';

function box(width: number, depth: number, height: number, z0 = 0): CompiledMesh {
  const x0 = -width / 2;
  const x1 = width / 2;
  const y0 = -depth / 2;
  const y1 = depth / 2;
  const z1 = z0 + height;
  return {
    positions: new Float32Array([
      x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
    ]),
    indices: new Uint32Array([
      0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
    ]),
    triangleCount: 12,
    volumeMm3: width * depth * height,
    bounds: { min: { x: x0, y: y0, z: z0 }, max: { x: x1, y: y1, z: z1 } },
  };
}

function merge(a: CompiledMesh, b: CompiledMesh): CompiledMesh {
  const positions = new Float32Array(a.positions.length + b.positions.length);
  positions.set(a.positions, 0);
  positions.set(b.positions, a.positions.length);
  const indices = new Uint32Array(a.indices.length + b.indices.length);
  indices.set(a.indices, 0);
  const vertexBase = a.positions.length / 3;
  for (let index = 0; index < b.indices.length; index += 1) {
    indices[a.indices.length + index] = (b.indices[index] ?? 0) + vertexBase;
  }
  return {
    positions,
    indices,
    triangleCount: a.triangleCount + b.triangleCount,
    volumeMm3: a.volumeMm3 + b.volumeMm3,
    bounds: {
      min: {
        x: Math.min(a.bounds.min.x, b.bounds.min.x),
        y: Math.min(a.bounds.min.y, b.bounds.min.y),
        z: Math.min(a.bounds.min.z, b.bounds.min.z),
      },
      max: {
        x: Math.max(a.bounds.max.x, b.bounds.max.x),
        y: Math.max(a.bounds.max.y, b.bounds.max.y),
        z: Math.max(a.bounds.max.z, b.bounds.max.z),
      },
    },
  };
}

function tee(): CompiledMesh {
  return merge(box(4, 4, 10), box(18, 18, 3, 10));
}

const resin = printerProfileSchema.parse({
  ...defaultMslaProfile,
  minLayerHeightMm: 0.5,
  maxLayerHeightMm: 0.5,
  burnInLayerCount: 0,
  transitionLayerCount: 0,
  antiAliasing: 'off',
});

describe('resin supports', () => {
  it('places supports under a cap overhang and a floating island', () => {
    const overhang = generateResinSupports({
      mesh: tee(),
      profile: resin,
      settings: defaultResinSupportSettings,
    });
    assert.ok(overhang.supports.length >= 2);
    assert.ok(overhang.supports.some((support) => support.source === 'overhang' || support.contactZ > 9));
    const island = generateResinSupports({
      mesh: box(8, 8, 4, 6),
      profile: resin,
      settings: defaultResinSupportSettings,
    });
    assert.ok(island.supports.length >= 1);
    assert.ok(island.supports.some((support) => support.source === 'island' || support.baseZ < 1));
    assert.ok(island.supports.every((support) => support.contactZ > 5));
  });

  it('does not use nozzle diameter or FDM wall rules', () => {
    const floor = resinSupportFloorMm(resin);
    assert.equal(floor, Math.max(0.05, (resin.xyResolutionMicrons / 1000) * 4));
    assert.notEqual(floor, defaultFdmProfile.nozzleDiameterMm);
    assert.throws(
      () =>
        generateResinSupports({
          mesh: tee(),
          profile: defaultFdmProfile,
          settings: defaultResinSupportSettings,
        }),
      /MSLA/,
    );
    const plan = generateResinSupports({
      mesh: tee(),
      profile: printerProfileSchema.parse({ ...resin, nozzleDiameterMm: 2.5 }),
      settings: defaultResinSupportSettings,
    });
    const same = generateResinSupports({
      mesh: tee(),
      profile: resin,
      settings: defaultResinSupportSettings,
    });
    assert.equal(plan.supports.length, same.supports.length);
  });

  it('changes count and size when spacing, thickness, base, and tip penetration change', () => {
    const sparse = generateResinSupports({
      mesh: tee(),
      profile: resin,
      settings: { ...defaultResinSupportSettings, spacingMm: 8, bridges: false },
    });
    const dense = generateResinSupports({
      mesh: tee(),
      profile: resin,
      settings: { ...defaultResinSupportSettings, spacingMm: 2.5, bridges: false },
    });
    assert.ok(dense.supports.length > sparse.supports.length);
    const light = settingsForStyle('light', false);
    const heavy = settingsForStyle('heavy', false);
    assert.ok(heavy.thicknessMm > light.thicknessMm);
    assert.ok(heavy.spacingMm < light.spacingMm);
    const sample = dense.supports[0];
    assert.ok(sample);
    const thin = supportRadiusAtZ(sample, { ...defaultResinSupportSettings, thicknessMm: 0.8 }, sample.baseZ + 2);
    const thick = supportRadiusAtZ(sample, { ...defaultResinSupportSettings, thicknessMm: 2 }, sample.baseZ + 2);
    assert.ok(thick > thin);
    const smallBase = supportRadiusAtZ(sample, { ...defaultResinSupportSettings, baseSizeMm: 4 }, sample.baseZ);
    const largeBase = supportRadiusAtZ(sample, { ...defaultResinSupportSettings, baseSizeMm: 10 }, sample.baseZ);
    assert.ok(largeBase > smallBase);
    const shallow = supportRadiusAtZ(
      sample,
      { ...defaultResinSupportSettings, tipPenetrationMm: 0.1 },
      sample.contactZ + 0.25,
    );
    const deep = supportRadiusAtZ(
      sample,
      { ...defaultResinSupportSettings, tipPenetrationMm: 0.6 },
      sample.contactZ + 0.25,
    );
    assert.equal(shallow, 0);
    assert.ok(deep > 0);
  });

  it('adds auto bridges and a hand-drawn support between two supports', () => {
    const open = generateResinSupports({
      mesh: tee(),
      profile: resin,
      settings: { ...defaultResinSupportSettings, spacingMm: 3, bridges: false },
    });
    assert.equal(open.bridges.length, 0);
    const braced = generateResinSupports({
      mesh: tee(),
      profile: resin,
      settings: { ...defaultResinSupportSettings, spacingMm: 3, bridges: true },
    });
    assert.ok(braced.supports.length >= 2);
    const a = braced.supports[0];
    const b = braced.supports[1];
    assert.ok(a && b);
    const manual = addManualSupportBridge({ ...braced, bridges: [] }, a.id, b.id);
    assert.equal(manual.bridges.length, 1);
    assert.equal(manual.bridges[0]?.manual, true);
    const again = addManualSupportBridge(manual, b.id, a.id);
    assert.equal(again.bridges.length, 1);
  });

  it('paints supports into the resin slice mask', () => {
    const mesh = tee();
    const plan = generateResinSupports({
      mesh,
      profile: resin,
      settings: { ...defaultResinSupportSettings, spacingMm: 3, bridges: true },
    });
    assert.ok(plan.supports.length >= 2);
    const bare = sliceResin({ mesh, profile: resin, bed: { x: 40, y: 40 } });
    const supported = sliceResin({ mesh, profile: resin, bed: { x: 40, y: 40 }, supports: plan });
    const z = 4;
    const bareLayer = bare.layers.find((layer) => Math.abs(layer.zMm - z) < 0.3);
    const supportedLayer = supported.layers.find((layer) => Math.abs(layer.zMm - z) < 0.3);
    assert.ok(bareLayer && supportedLayer);
    assert.ok(supportedLayer.filledPixels > bareLayer.filledPixels);
    const mask = rasterizeMask({
      mesh,
      zMm: 1,
      bed: { x: 40, y: 40 },
      antiAliasing: 'off',
      longEdge: 80,
    });
    const before = mask.gray.reduce((sum, pixel) => sum + pixel, 0);
    paintResinSupports({
      gray: mask.gray,
      width: mask.width,
      height: mask.height,
      bed: { x: 40, y: 40 },
      zMm: 1,
      plan,
    });
    const after = mask.gray.reduce((sum, pixel) => sum + pixel, 0);
    assert.ok(after > before);
  });
});
