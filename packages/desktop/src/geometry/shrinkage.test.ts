import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema, shrinkageCompensation } from '@nodestudio/shared';
import type { CompiledMesh } from './mesh.js';
import { featureFloor } from './process-rules.js';
import { defaultFdmProfile, defaultMslaProfile, tallGantryProfile } from '../profiles.js';
import { compensateShrinkage, shrinkageSliceNote } from './shrinkage.js';

const mesh: CompiledMesh = {
  positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 10]),
  indices: new Uint32Array([0, 1, 2]),
  triangleCount: 1,
  volumeMm3: 100,
  bounds: {
    min: { x: 0, y: 0, z: 0 },
    max: { x: 10, y: 10, z: 10 },
  },
};

describe('material shrinkage', () => {
  it('leaves a 0 percent mesh unchanged and grows a 2 percent mesh', () => {
    assert.equal(compensateShrinkage(mesh, 0), mesh);
    assert.equal(shrinkageSliceNote(0), '');
    const factor = shrinkageCompensation(2);
    const grown = compensateShrinkage(mesh, 2);
    assert.equal(mesh.positions[3], 10);
    assert.ok(Math.abs((grown.positions[3] ?? 0) - 10 * factor) < 1e-6);
    assert.ok(Math.abs(grown.bounds.max.z - 10 * factor) < 1e-6);
    assert.ok(Math.abs(grown.volumeMm3 - 100 * factor * factor * factor) < 1e-6);
    assert.equal(grown.indices, mesh.indices);
    assert.match(shrinkageSliceNote(2), /2% grows this slice and export by 1\.020×/);
  });

  it('uses the same compensation for FDM and MSLA and leaves clearance and walls alone', () => {
    const fdm = printerProfileSchema.parse({ ...defaultFdmProfile, materialShrinkagePercent: 2 });
    const resin = printerProfileSchema.parse({
      ...defaultMslaProfile,
      nozzleDiameterMm: 0.8,
      materialShrinkagePercent: 2,
    });
    assert.equal(shrinkageCompensation(fdm.materialShrinkagePercent), shrinkageCompensation(resin.materialShrinkagePercent));
    assert.equal(fdm.clearanceToleranceMm, defaultFdmProfile.clearanceToleranceMm);
    assert.equal(resin.clearanceToleranceMm, defaultMslaProfile.clearanceToleranceMm);
    assert.deepEqual(featureFloor(resin), featureFloor(defaultMslaProfile));
    assert.notEqual(featureFloor(resin).minXyMm, 2 * resin.nozzleDiameterMm);
    assert.equal(tallGantryProfile.buildVolumeMm.z, 1500);
    assert.equal(tallGantryProfile.axes.z.motion, 'ballScrew');
    assert.equal(tallGantryProfile.axes.z.pitchMm, 10);
    assert.equal(tallGantryProfile.materialShrinkagePercent, 0);
  });
});
