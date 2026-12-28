import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  defaultCncProfile,
  defaultFdmProfile,
  defaultLaserProfile,
  defaultMslaProfile,
  seedLibrary,
  tallGantryProfile,
} from './profiles.js';
import {
  defaultProfileIdForJob,
  jobFromKinematics,
  kinematicsForJob,
  libraryForJob,
  machinesForJob,
  meshyHint,
  plainSliceNote,
} from './job.js';

describe('maker jobs', () => {
  it('maps print, mill, and laser onto the existing engines', () => {
    assert.equal(jobFromKinematics('FDM'), 'filament');
    assert.equal(jobFromKinematics('MSLA'), 'resin');
    assert.equal(jobFromKinematics('CNC'), 'mill');
    assert.equal(jobFromKinematics('LASER'), 'laser');
    assert.equal(kinematicsForJob('filament'), 'FDM');
    assert.equal(kinematicsForJob('resin'), 'MSLA');
    assert.equal(defaultProfileIdForJob('filament'), defaultFdmProfile.id);
    assert.equal(defaultProfileIdForJob('resin'), defaultMslaProfile.id);
  });

  it('keeps the tall gantry and a custom machine on the filament pick', () => {
    const machines = machinesForJob('filament');
    assert.equal(machines.some((item) => item.id === tallGantryProfile.id), true);
    assert.equal(machines.some((item) => item.id === 'custom'), true);
    const library = libraryForJob(seedLibrary(), 'filament', tallGantryProfile.id);
    assert.equal(library.activeId, tallGantryProfile.id);
    const resin = libraryForJob(library, 'resin', defaultMslaProfile.id);
    assert.equal(resin.activeId, defaultMslaProfile.id);
    const mill = libraryForJob(resin, 'mill', defaultCncProfile.id);
    assert.equal(mill.activeId, defaultCncProfile.id);
    const laser = libraryForJob(mill, 'laser', defaultLaserProfile.id);
    assert.equal(laser.activeId, defaultLaserProfile.id);
  });

  it('uses plain Meshy hints until advanced is on', () => {
    assert.equal(meshyHint('filament', false, 'FDM bed 220 × 220 × 250 mm. Wall floor 0.8 mm.'), 'Describe a filament part.');
    assert.equal(meshyHint('resin', false, 'MSLA vat. Resin has no nozzle.'), 'Describe a resin part.');
    assert.equal(meshyHint('mill', true, 'CNC work area. Tool 3.175 mm.'), 'CNC work area. Tool 3.175 mm.');
  });

  it('keeps slice notes in plain words on the first job screen', () => {
    assert.match(plainSliceNote('filament', 60), /Export G-code/);
    assert.doesNotMatch(plainSliceNote('filament', 60), /PATH|CLI/);
    assert.match(plainSliceNote('resin', 400), /Export SL1/);
    assert.doesNotMatch(plainSliceNote('resin', 400), /Moonraker|SL1S/);
    assert.doesNotMatch(plainSliceNote('mill', 6), /GRBL/);
    assert.doesNotMatch(plainSliceNote('laser', 1), /GRBL|NodeStudio does not send/);
  });
});
