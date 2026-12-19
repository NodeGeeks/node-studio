import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nodeGraphSchema, printerProfileSchema, type PrinterProfile } from '@nodestudio/shared';
import { bedNotices, featureFloor, featureNotices, suggestedPins } from './process-rules.js';
import { defaultCncProfile, defaultFdmProfile, defaultLaserProfile, defaultMslaProfile } from '../profiles.js';

const thinGraph = nodeGraphSchema.parse({
  nodes: [
    {
      id: 'rib',
      type: 'BasePrimitive',
      name: 'Rib',
      primitive: { kind: 'box', widthMm: 0.2, depthMm: 10, heightMm: 0.5 },
    },
  ],
  edges: [],
});

function mslaWithNozzle(nozzleDiameterMm: number, xyResolutionMicrons: number): PrinterProfile {
  return printerProfileSchema.parse({
    ...defaultMslaProfile,
    nozzleDiameterMm,
    xyResolutionMicrons,
    maxLayerHeightMm: 0.1,
  });
}

describe('process rules', () => {
  it('uses a 2 × nozzle wall for FDM and pixels plus layer height for MSLA', () => {
    assert.deepEqual(featureFloor(defaultFdmProfile), { minXyMm: 0.8, minZMm: 0.8 });
    assert.deepEqual(featureFloor(defaultMslaProfile), { minXyMm: 0.035, minZMm: 0.01 });
  });

  it('does not apply the nozzle to an MSLA feature warning', () => {
    const resin = mslaWithNozzle(0.4, 50);
    assert.deepEqual(featureFloor(resin), { minXyMm: 0.05, minZMm: 0.01 });
    assert.equal(featureNotices(thinGraph, defaultFdmProfile).length, 1);
    assert.equal(featureNotices(thinGraph, resin).length, 0);
    assert.match(featureNotices(thinGraph, defaultFdmProfile)[0]?.message ?? '', /nozzle/);
    const finePitch = featureNotices(thinGraph, mslaWithNozzle(0.05, 400));
    assert.equal(finePitch.length, 1);
    assert.match(finePitch[0]?.message ?? '', /MSLA/);
    assert.doesNotMatch(finePitch[0]?.message ?? '', /nozzle/);
  });

  it('fits the same centered mesh to either bed size', () => {
    const bounds = {
      min: { x: -25, y: -16, z: 0 },
      max: { x: 25, y: 16, z: 12 },
    };
    assert.equal(bedNotices(bounds, defaultFdmProfile).length, 0);
    assert.equal(bedNotices(bounds, defaultMslaProfile).length, 0);
    const wide = {
      min: { x: -90, y: -10, z: 0 },
      max: { x: 90, y: 10, z: 10 },
    };
    assert.equal(bedNotices(wide, defaultFdmProfile).length, 0);
    assert.match(bedNotices(wide, defaultMslaProfile)[0]?.message ?? '', /MSLA bed/);
  });

  it('sizes alignment pins from the nozzle on FDM and from the pixel on MSLA', () => {
    const fdm = suggestedPins(defaultFdmProfile);
    assert.ok(fdm.pinDiameterMm >= featureFloor(defaultFdmProfile).minXyMm);

    const resin = mslaWithNozzle(2.5, 35);
    const pins = suggestedPins(resin);
    assert.ok(pins.pinDiameterMm < resin.nozzleDiameterMm);
    assert.ok(pins.pinDiameterMm < 2 * resin.nozzleDiameterMm);
    assert.ok(pins.pinDiameterMm < Math.min(resin.buildVolumeMm.x, resin.buildVolumeMm.y, resin.buildVolumeMm.z));
  });

  it('does not apply nozzle or resin rules to a mill or a laser', () => {
    assert.deepEqual(featureFloor(defaultCncProfile), { minXyMm: 3.175, minZMm: 1 });
    assert.deepEqual(featureFloor(defaultLaserProfile), { minXyMm: 0.1, minZMm: 0.1 });
    const millNotice = featureNotices(thinGraph, defaultCncProfile)[0]?.message ?? '';
    const hairline = nodeGraphSchema.parse({
      nodes: [
        {
          id: 'hair',
          type: 'BasePrimitive',
          name: 'Hair',
          primitive: { kind: 'box', widthMm: 0.05, depthMm: 10, heightMm: 0.05 },
        },
      ],
      edges: [],
    });
    const laserNotice = featureNotices(hairline, defaultLaserProfile)[0]?.message ?? '';
    assert.match(millNotice, /mill floor/);
    assert.match(laserNotice, /laser floor/);
    assert.equal(featureNotices(thinGraph, defaultLaserProfile).length, 0);
    assert.doesNotMatch(millNotice, /nozzle/);
    assert.doesNotMatch(laserNotice, /nozzle/);
    assert.doesNotMatch(millNotice, /MSLA/);
    const wide = {
      min: { x: -160, y: -10, z: 0 },
      max: { x: 160, y: 10, z: 10 },
    };
    assert.match(bedNotices(wide, defaultCncProfile)[0]?.message ?? '', /CNC work area/);
    assert.equal(bedNotices(wide, defaultLaserProfile).length, 0);
  });
});
