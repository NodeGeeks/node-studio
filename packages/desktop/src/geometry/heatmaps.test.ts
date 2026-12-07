import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { faceReports, heatmapLegend, meshHeatColors } from './heatmaps.js';
import type { CompiledMesh } from './mesh.js';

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

describe('overhang and wall heatmaps', () => {
  it('marks a flat underside and leaves the top and walls printable', () => {
    const reports = faceReports(boxMesh(10, 10, 10), defaultFdmProfile);
    const undersides = reports.filter((face) => face.overhangDeg > 80);
    const tops = reports.filter((face) => face.overhangDeg < -80);
    const walls = reports.filter((face) => Math.abs(face.overhangDeg) < 5);
    assert.equal(undersides.length, 2);
    assert.equal(tops.length, 2);
    assert.equal(walls.length, 8);
    const colors = meshHeatColors(boxMesh(10, 10, 10), 'overhang', defaultFdmProfile);
    assert.ok((colors[0] ?? 0) > 0.7);
    assert.ok((colors[4 * 3 + 1] ?? 0) > 0.6);
  });

  it('uses 2 × nozzle on FDM and the resin floor on MSLA', () => {
    const thick = faceReports(boxMesh(10, 10, 10), defaultFdmProfile);
    assert.equal(thick.some((face) => face.thin), false);
    const slab = boxMesh(10, 10, 0.2);
    const fdm = faceReports(slab, defaultFdmProfile);
    const resin = faceReports(slab, defaultMslaProfile);
    assert.ok(fdm.some((face) => face.thin));
    assert.equal(resin.some((face) => face.thin), false);
    const fdmLegend = heatmapLegend('walls', defaultFdmProfile);
    const resinLegend = heatmapLegend('walls', defaultMslaProfile);
    assert.match(fdmLegend?.detail ?? '', /2 × 0\.4 mm nozzle/);
    assert.match(resinLegend?.detail ?? '', /35 µm/);
    assert.match(resinLegend?.detail ?? '', /no nozzle/);
    assert.doesNotMatch(resinLegend?.detail ?? '', /2 ×/);
    const overhang = heatmapLegend('overhang', defaultMslaProfile);
    assert.match(overhang?.detail ?? '', /no nozzle/);
  });
});
