import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import {
  defaultFdmProfile,
  defaultMslaProfile,
  duplicateActive,
  parseLibrary,
  removeProfile,
  seedLibrary,
  selectKinematics,
  selectProfile,
  tallGantryProfile,
} from './profiles.js';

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
    assert.equal(defaultMslaProfile.axes.z.motion, 'leadScrew');
    assert.equal(defaultMslaProfile.axes.z.pitchMm, 8);
  });

  it('saves a 1500 mm gantry and switches back to it from MSLA', () => {
    assert.equal(tallGantryProfile.buildVolumeMm.z, 1500);
    assert.equal(tallGantryProfile.axes.x.motion, 'ballScrew');
    assert.equal(tallGantryProfile.axes.x.pitchMm, 20);
    assert.equal(tallGantryProfile.axes.y.motion, 'belt');
    assert.equal(tallGantryProfile.axes.y.pitchMm, undefined);
    const library = seedLibrary();
    const resin = selectKinematics(library, 'MSLA');
    assert.equal(resin.activeId, defaultMslaProfile.id);
    const back = selectKinematics(selectProfile(resin, tallGantryProfile.id), 'MSLA');
    const again = selectKinematics(back, 'FDM');
    assert.equal(again.activeId, tallGantryProfile.id);
    const copy = duplicateActive(again, 'tall-copy');
    assert.equal(copy.activeId, 'tall-copy');
    assert.equal(copy.profiles.find((profile) => profile.id === 'tall-copy')?.buildVolumeMm.z, 1500);
    const removed = removeProfile(copy, 'tall-copy');
    assert.equal(removed.profiles.some((profile) => profile.id === 'tall-copy'), false);
    assert.equal(parseLibrary({ version: 1, profiles: [tallGantryProfile], activeId: 'missing', lastId: {} }).activeId, 'tall-gantry');
  });
});
