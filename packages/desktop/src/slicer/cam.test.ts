import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultCncProfile, defaultFdmProfile, defaultLaserProfile } from '../profiles.js';
import type { CompiledMesh } from '../geometry/mesh.js';
import { planCamJob } from './cam.js';

function boxMesh(width: number, depth: number, height: number): CompiledMesh {
  const x0 = -width / 2;
  const x1 = width / 2;
  const y0 = -depth / 2;
  const y1 = depth / 2;
  const positions = new Float32Array([
    x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0, x0, y0, height, x1, y0, height, x1, y1, height, x0, y1, height,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
  ]);
  return {
    positions,
    indices,
    triangleCount: 12,
    volumeMm3: width * depth * height,
    bounds: { min: { x: x0, y: y0, z: 0 }, max: { x: x1, y: y1, z: height } },
  };
}

describe('CNC and laser toolpaths', () => {
  it('mills a 2.5D path with tool diameter, stepdown, and feed', () => {
    const job = planCamJob(boxMesh(20, 12, 4), defaultCncProfile);
    assert.equal(job.plan.kinematics, 'CNC');
    assert.ok(job.plan.layers.length >= 4);
    assert.ok((job.plan.layers[0]?.loops.length ?? 0) > 0);
    assert.match(job.plan.note, /3\.175 mm/);
    assert.match(job.plan.note, /stepdown 1 mm/);
    assert.match(job.plan.note, /800 mm\/min/);
    assert.match(job.gcode, /G21/);
    assert.match(job.gcode, /G1 X/);
    assert.match(job.gcode, /F800/);
    assert.match(job.gcode, /F200/);
    assert.match(job.gcode, /does not send mill jobs/);
    assert.doesNotMatch(job.gcode, /M104/);
    assert.doesNotMatch(job.gcode, /nozzle/i);
  });

  it('writes GRBL laser mode with M3 or M4 and S power', () => {
    const engrave = planCamJob(boxMesh(16, 10, 3), defaultLaserProfile);
    assert.equal(engrave.plan.kinematics, 'LASER');
    assert.ok((engrave.plan.layers[0]?.loops.length ?? 0) > 0);
    assert.ok((engrave.plan.layers[0]?.zMm ?? 0) > 3);
    assert.match(engrave.gcode, /M4 S800/);
    assert.match(engrave.gcode, /F1200/);
    assert.match(engrave.gcode, /does not send laser jobs/);
    assert.doesNotMatch(engrave.gcode, /M104/);
    const cut = planCamJob(boxMesh(16, 10, 3), { ...defaultLaserProfile, laserMode: 'cut', laserPasses: 2, laserPowerS: 950 });
    assert.equal(cut.plan.layers.length, 2);
    assert.match(cut.gcode, /M3 S950/);
    assert.match(cut.plan.note, /cut/);
  });

  it('refuses a printer profile', () => {
    assert.throws(() => planCamJob(boxMesh(10, 10, 2), defaultFdmProfile), /CNC mill or a laser/);
  });
});
