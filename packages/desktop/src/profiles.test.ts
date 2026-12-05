import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import { defaultFdmProfile, defaultMslaProfile } from './profiles.js';

describe('local printer defaults', () => {
  it('keeps an FDM bed of 220 × 220 × 250 mm with a 0.4 mm nozzle', () => {
    assert.equal(printerProfileSchema.safeParse(defaultFdmProfile).success, true);
    assert.equal(defaultFdmProfile.kinematics, 'FDM');
    assert.deepEqual(defaultFdmProfile.buildVolumeMm, { x: 220, y: 220, z: 250 });
    assert.equal(defaultFdmProfile.nozzleDiameterMm, 0.4);
  });

  it('keeps a distinct MSLA bed and does not treat the nominal nozzle as the process', () => {
    assert.equal(printerProfileSchema.safeParse(defaultMslaProfile).success, true);
    assert.equal(defaultMslaProfile.kinematics, 'MSLA');
    assert.deepEqual(defaultMslaProfile.buildVolumeMm, { x: 150, y: 80, z: 175 });
    assert.equal(defaultMslaProfile.xyResolutionMicrons, 35);
    assert.notEqual(defaultMslaProfile.buildVolumeMm.x, defaultFdmProfile.buildVolumeMm.x);
    assert.notEqual(defaultMslaProfile.buildVolumeMm.y, defaultFdmProfile.buildVolumeMm.y);
  });
});
