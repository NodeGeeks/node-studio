import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import {
  brandsForJob,
  catalogModel,
  catalogModelsForJob,
  catalogProfile,
} from './catalog.js';
import { customChoicesForJob, libraryForJob } from './job.js';
import { seedLibrary, tallGantryProfile } from './profiles.js';

describe('machine catalog', () => {
  it('offers a broad brand list for filament, resin, mill, and laser', () => {
    assert.ok(brandsForJob('filament').length >= 10);
    assert.ok(brandsForJob('resin').length >= 5);
    assert.ok(brandsForJob('mill').length >= 5);
    assert.ok(brandsForJob('laser').length >= 8);
    assert.ok(catalogModelsForJob('filament').length >= 30);
    assert.ok(catalogModelsForJob('resin').length >= 12);
    assert.ok(catalogModelsForJob('mill').length >= 12);
    assert.ok(catalogModelsForJob('laser').length >= 12);
  });

  it('keeps filament and resin catalogs separate', () => {
    const filamentIds = new Set(catalogModelsForJob('filament').map((item) => item.id));
    for (const model of catalogModelsForJob('resin')) {
      assert.equal(filamentIds.has(model.id), false);
      assert.equal(model.profile.kinematics, 'MSLA');
      assert.equal(model.profile.nozzleDiameterMm, 0.05);
    }
    for (const model of catalogModelsForJob('filament')) {
      assert.equal(model.profile.kinematics, 'FDM');
      assert.ok(model.profile.nozzleDiameterMm >= 0.4);
    }
  });

  it('loads published defaults for a Bambu P1S, Saturn 4 Ultra, Shapeoko, and xTool S1', () => {
    const p1s = catalogProfile('bambu-p1s');
    assert.ok(p1s);
    assert.equal(printerProfileSchema.safeParse(p1s).success, true);
    assert.deepEqual(p1s.buildVolumeMm, { x: 256, y: 256, z: 256 });
    assert.equal(p1s.nozzleDiameterMm, 0.4);
    assert.equal(p1s.printSpeedMmS, 200);
    assert.equal(p1s.hotendTempC, 220);

    const saturn = catalogProfile('elegoo-saturn-4-ultra');
    assert.ok(saturn);
    assert.equal(saturn.kinematics, 'MSLA');
    assert.deepEqual(saturn.buildVolumeMm, { x: 218.88, y: 122.88, z: 220 });
    assert.equal(saturn.xyResolutionMicrons, 24);
    assert.equal(saturn.exposureTimeS, 2.5);

    const shapeoko = catalogProfile('carbide-shapeoko-5-pro-4x4');
    assert.ok(shapeoko);
    assert.equal(shapeoko.kinematics, 'CNC');
    assert.deepEqual(shapeoko.buildVolumeMm, { x: 1237, y: 1237, z: 155 });
    assert.equal(shapeoko.axes.x.motion, 'ballScrew');

    const s1 = catalogProfile('xtool-s1');
    assert.ok(s1);
    assert.equal(s1.kinematics, 'LASER');
    assert.deepEqual(s1.buildVolumeMm, { x: 498, y: 319, z: 42 });
  });

  it('parses every catalog profile and keeps unique ids', () => {
    const ids = new Set<string>();
    for (const job of ['filament', 'resin', 'mill', 'laser'] as const) {
      for (const model of catalogModelsForJob(job)) {
        assert.equal(ids.has(model.id), false, model.id);
        ids.add(model.id);
        assert.equal(printerProfileSchema.safeParse(model.profile).success, true, model.id);
        assert.equal(catalogModel(model.id)?.profile.id, model.id);
      }
    }
  });

  it('adds a chosen catalog model to the saved library', () => {
    const library = libraryForJob(seedLibrary(), 'filament', 'bambu-p1s');
    assert.equal(library.activeId, 'bambu-p1s');
    assert.equal(library.profiles.some((profile) => profile.id === 'bambu-p1s'), true);
    const resin = libraryForJob(library, 'resin', 'elegoo-saturn-4-ultra');
    assert.equal(resin.activeId, 'elegoo-saturn-4-ultra');
    const mill = libraryForJob(resin, 'mill', 'carbide-shapeoko-4');
    assert.equal(mill.activeId, 'carbide-shapeoko-4');
    const laser = libraryForJob(mill, 'laser', 'xtool-s1');
    assert.equal(laser.activeId, 'xtool-s1');
  });

  it('keeps the tall gantry and a custom machine on the filament custom path', () => {
    const custom = customChoicesForJob('filament');
    assert.equal(custom.some((item) => item.id === tallGantryProfile.id), true);
    assert.equal(custom.some((item) => item.id === 'custom'), true);
    const library = libraryForJob(seedLibrary(), 'filament', tallGantryProfile.id);
    assert.equal(library.activeId, tallGantryProfile.id);
    assert.equal(library.profiles.find((profile) => profile.id === tallGantryProfile.id)?.buildVolumeMm.z, 1500);
  });
});
