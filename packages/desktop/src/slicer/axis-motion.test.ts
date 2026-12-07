import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import { defaultFdmProfile, defaultMslaProfile, tallGantryProfile } from '../profiles.js';
import { axisFeeds, estimatePlanSeconds, motionSummary } from './axis-motion.js';
import { planToGcode } from './gcode.js';
import { planSlices } from './slice-plan.js';

const box = {
  min: { x: -10, y: -5, z: 0 },
  max: { x: 10, y: 5, z: 2 },
};

const tallPart = {
  min: { x: 0, y: 0, z: 0 },
  max: { x: 2, y: 2, z: 1500 },
};

describe('axis motion in the FDM plan', () => {
  it('keeps belt print moves at the requested speed and slows an 8 mm lead screw', () => {
    const feeds = axisFeeds(defaultFdmProfile);
    assert.equal(defaultFdmProfile.axes.z.motion, 'leadScrew');
    assert.equal(defaultFdmProfile.axes.z.pitchMm, 8);
    assert.equal(feeds.xFeedMmS, 60);
    assert.equal(feeds.yFeedMmS, 60);
    assert.equal(feeds.zFeedMmS, 24);
    const slowX = printerProfileSchema.parse({
      ...defaultFdmProfile,
      id: 'lead-x',
      name: 'Lead screw X',
      axes: {
        x: { motion: 'leadScrew', pitchMm: 8 },
        y: { motion: 'belt' },
        z: { motion: 'leadScrew', pitchMm: 8 },
      },
    });
    assert.equal(axisFeeds(slowX).xFeedMmS, 24);
    assert.equal(axisFeeds(slowX).yFeedMmS, 60);
  });

  it('moves a 1500 mm Z ball screw faster than the default lead screw', () => {
    assert.equal(tallGantryProfile.buildVolumeMm.z, 1500);
    assert.equal(tallGantryProfile.axes.z.motion, 'ballScrew');
    assert.equal(tallGantryProfile.axes.z.pitchMm, 10);
    assert.equal(tallGantryProfile.axes.x.motion, 'ballScrew');
    assert.equal(tallGantryProfile.axes.x.pitchMm, 20);
    const gantry = axisFeeds(tallGantryProfile);
    assert.equal(gantry.xFeedMmS, 60);
    assert.equal(gantry.yFeedMmS, 60);
    assert.equal(gantry.zFeedMmS, 100);
    assert.ok(gantry.zFeedMmS > axisFeeds(defaultFdmProfile).zFeedMmS);

    const onGantry = planSlices({ bounds: tallPart, profile: tallGantryProfile, maxLayers: 30 });
    const onLead = planSlices({ bounds: tallPart, profile: defaultFdmProfile, maxLayers: 30 });
    const gantrySeconds = estimatePlanSeconds(onGantry, gantry);
    const leadSeconds = estimatePlanSeconds(onLead, axisFeeds(defaultFdmProfile));
    assert.ok(gantrySeconds < leadSeconds - 20, `${gantrySeconds} should be well under ${leadSeconds}`);
    const summary = motionSummary(tallGantryProfile, onGantry);
    assert.match(summary, /ball screw/);
    assert.match(summary, /1500 mm/);
    assert.match(summary, /100 mm\/s/);
  });

  it('writes the screw feed into FDM G-code and leaves it off resin', () => {
    const fdm = planToGcode(planSlices({ bounds: box, profile: defaultFdmProfile }), defaultFdmProfile);
    assert.match(fdm, /G0 Z0.200 F1440/);
    assert.match(fdm, /F3600/);
    assert.match(fdm, /Z 24 leadScrew/);
    const gantry = planToGcode(planSlices({ bounds: box, profile: tallGantryProfile }), tallGantryProfile);
    assert.match(gantry, /G0 Z0.200 F6000/);
    assert.match(gantry, /Z 100 ballScrew/);
    const resin = planToGcode(planSlices({ bounds: box, profile: defaultMslaProfile }), defaultMslaProfile);
    assert.match(resin, /exposure seconds/);
    assert.doesNotMatch(resin, /axis feeds/);
    assert.doesNotMatch(resin, /leadScrew|ballScrew/);
    assert.equal(motionSummary(defaultMslaProfile, planSlices({ bounds: box, profile: defaultMslaProfile })), '');
  });
});
