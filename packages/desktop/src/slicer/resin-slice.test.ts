import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { printerProfileSchema } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { shouldRunSlicer } from './sidecar.js';
import { planSlices } from './slice-plan.js';
import { estimateResinSeconds, resinSliceArchive, resinSliceToText, sliceResin } from './resin-slice.js';
import { readSl1, sl1Machine, sl1NumFade } from './sl1.js';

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
  burnInLayerCount: 0,
  transitionLayerCount: 0,
  liftHeightMm: 0,
  antiAliasing: 'off',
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
    assert.match(text, /normal exposure seconds: 7.5/);
    assert.match(text, /LAYER:0 z=0.050 role=normal exposure=7.5 filled=/);
    assert.match(text, /not a printer file/);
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
      burnInLayerCount: 0,
      transitionLayerCount: 0,
    });
    const slice = sliceResin({ mesh: taper(), profile: tall, bed: { x: 40, y: 40 } });
    const base = slice.layers.find((layer) => layer.zMm === 2);
    const top = slice.layers.find((layer) => layer.zMm === 16);
    assert.ok(base && top);
    assert.ok(base.filledPixels > top.filledPixels);
    assert.ok(top.filledPixels > 0);
  });

  it('uses burn-in, transition, and lift in the time estimate', () => {
    const timed = printerProfileSchema.parse({
      ...resin,
      burnInLayerCount: 2,
      burnInExposureTimeS: 20,
      transitionLayerCount: 2,
      exposureTimeS: 4,
      liftHeightMm: 6,
      liftSpeedMmS: 2,
    });
    const slice = sliceResin({ mesh: box(10, 10, 1), profile: timed, bed: { x: 40, y: 40 } });
    assert.equal(slice.layers[0]?.role, 'burn-in');
    assert.equal(slice.layers[0]?.exposureTimeS, 20);
    assert.equal(slice.layers[1]?.exposureTimeS, 20);
    assert.equal(slice.layers[2]?.role, 'transition');
    assert.equal(slice.layers[2]?.exposureTimeS, 14.667);
    assert.equal(slice.layers[3]?.exposureTimeS, 9.333);
    assert.equal(slice.layers[4]?.role, 'normal');
    assert.equal(slice.layers[4]?.exposureTimeS, 4);
    const exposureOnly = printerProfileSchema.parse({ ...timed, liftHeightMm: 0 });
    const withLift = estimateResinSeconds(timed, slice.layers.length);
    const withoutLift = estimateResinSeconds(exposureOnly, slice.layers.length);
    assert.ok(withLift > withoutLift);
    assert.equal(Math.round((withLift - withoutLift) * 1000) / 1000, slice.layers.length * 6);
    assert.match(slice.note, /2 burn-in at 20 s/);
    assert.match(slice.note, /2 transition/);
    assert.match(slice.note, /Anti-aliasing is Off/);
    assert.match(slice.note, /Prusa SL1 archive/);
    assert.match(slice.note, /not sent to Moonraker/);
    assert.match(slice.note, /fades after the first layer/);
  });

  it('writes a Prusa SL1 archive and keeps the FDM path off that file', async () => {
    const tiny = printerProfileSchema.parse({
      ...defaultMslaProfile,
      buildVolumeMm: { x: 8, y: 8, z: 20 },
      xyResolutionMicrons: 2000,
      minLayerHeightMm: 1,
      maxLayerHeightMm: 1,
      burnInLayerCount: 1,
      burnInExposureTimeS: 10,
      transitionLayerCount: 3,
      exposureTimeS: 1,
      liftHeightMm: 4,
      liftSpeedMmS: 2,
      antiAliasing: 'off',
    });
    const file = await resinSliceArchive({
      mesh: box(3, 3, 2),
      profile: tiny,
      bed: { x: 8, y: 8 },
      jobName: 'Sample plate',
      now: new Date('2026-12-17T02:38:00Z'),
    });
    assert.equal(file.extension, 'sl1');
    assert.equal(file.printerModel, 'NodeStudio');
    assert.equal(file.matchesPrinter, false);
    assert.equal(file.scheduleMatches, true);
    assert.equal(sl1NumFade(tiny), 5);
    assert.equal(file.width, 4);
    assert.equal(file.height, 4);
    const read = readSl1(file.bytes);
    assert.equal(read.config['printerModel'], 'NodeStudio');
    assert.equal(read.config['expTime'], '1');
    assert.equal(read.config['expTimeFirst'], '10');
    assert.equal(read.config['numFade'], '5');
    assert.equal(read.config['layerHeight'], '1');
    assert.equal(read.config['jobDir'], 'Sampleplate');
    assert.equal(read.config['fileCreationTimestamp'], '2026-12-17 at 02:38:00 UTC');
    assert.equal(read.layers.length, 2);
    assert.equal(read.layers[0]?.name, 'Sampleplate00000.png');
    assert.equal(read.layers[0]?.width, 4);
    assert.equal(read.layers[0]?.height, 4);
    const gray = read.layers[0]?.gray ?? new Uint8Array();
    assert.equal(gray[0], 0);
    assert.equal(gray[1 * 4 + 1], 255);
    const seconds = estimateResinSeconds(tiny, 2);
    assert.equal(read.config['printTime'], String(Math.round(seconds * 1000) / 1000));
    assert.ok(seconds > 10 + 1);
    const smooth = await resinSliceArchive({
      mesh: box(3, 3, 2),
      profile: printerProfileSchema.parse({ ...tiny, antiAliasing: 'smooth' }),
      bed: { x: 8, y: 8 },
      jobName: 'edge',
    });
    const smoothGray = readSl1(smooth.bytes).layers[0]?.gray ?? new Uint8Array();
    assert.ok(smoothGray.some((pixel) => pixel > 0 && pixel < 255));
    assert.equal(sl1Machine(1440, 2560).model, 'SL1');
    assert.equal(sl1Machine(1440, 2560).extension, 'sl1');
    assert.equal(sl1Machine(1620, 2560).model, 'SL1S');
    assert.equal(sl1Machine(1620, 2560).extension, 'sl1s');
    assert.equal(sl1Machine(2560, 1440).portrait, false);
    assert.equal(sl1Machine(4, 4).matchesPrinter, false);
  });

  it('shows anti-aliasing in the layer preview', () => {
    const smooth = printerProfileSchema.parse({
      ...defaultMslaProfile,
      minLayerHeightMm: 2,
      maxLayerHeightMm: 2,
      antiAliasing: 'smooth',
      burnInLayerCount: 0,
      transitionLayerCount: 0,
    });
    const hard = printerProfileSchema.parse({ ...smooth, antiAliasing: 'off' });
    const soft = sliceResin({ mesh: taper(), profile: smooth, bed: { x: 40, y: 40 } });
    const binary = sliceResin({ mesh: taper(), profile: hard, bed: { x: 40, y: 40 } });
    const softValues = new Set<number>();
    const hardValues = new Set<number>();
    const softLayer = soft.layers[2];
    const hardLayer = binary.layers[2];
    assert.ok(softLayer && hardLayer);
    assert.equal(softLayer.antiAliasing, 'smooth');
    assert.equal(hardLayer.antiAliasing, 'off');
    for (let index = 0; index < softLayer.rgba.length; index += 4) {
      softValues.add(softLayer.rgba[index] ?? 0);
      hardValues.add(hardLayer.rgba[index] ?? 0);
    }
    assert.ok([...hardValues].every((value) => value === 20 || value === 122));
    assert.ok([...softValues].some((value) => value !== 20 && value !== 122));
  });
});
