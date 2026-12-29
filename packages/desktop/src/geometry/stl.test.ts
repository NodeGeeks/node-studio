import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sampleKinds } from '../plate/samples.js';
import { meshToStl } from './mesh-files.js';
import type { CompiledMesh } from './mesh.js';
import { stlToMesh } from './stl.js';

const sampleDir = join(dirname(fileURLToPath(import.meta.url)), '../../samples');

describe('sample STL files', () => {
  for (const kind of sampleKinds) {
    it(`keeps ${kind}.stl seated on the bed`, () => {
      const bytes = new Uint8Array(readFileSync(join(sampleDir, `${kind}.stl`)));
      const mesh = stlToMesh(bytes);
      assert.ok(mesh.triangleCount > 10);
      assert.ok(mesh.bounds.min.z >= -0.05, `min z ${mesh.bounds.min.z}`);
      assert.ok(mesh.bounds.max.z > 1);
      assert.ok(mesh.bounds.max.x - mesh.bounds.min.x < 80);
      assert.ok(mesh.bounds.max.y - mesh.bounds.min.y < 40);
      assert.ok(Math.abs(mesh.bounds.min.x + mesh.bounds.max.x) < 0.2);
    });
  }

  it('ships the official 3DBenchy STL unchanged', () => {
    const bytes = new Uint8Array(readFileSync(join(sampleDir, 'benchy.stl')));
    assert.equal(bytes.byteLength, 11_285_384);
    const mesh = stlToMesh(bytes);
    assert.equal(mesh.triangleCount, 225_706);
    assert.ok(Math.abs(mesh.bounds.max.x - mesh.bounds.min.x - 60) < 0.05);
    assert.ok(Math.abs(mesh.bounds.max.y - mesh.bounds.min.y - 31) < 0.05);
    assert.ok(Math.abs(mesh.bounds.max.z - 48) < 0.05);
  });

  it('reads a binary STL written by the exporter', () => {
    const source: CompiledMesh = {
      positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 1]),
      indices: new Uint32Array([0, 1, 2]),
      triangleCount: 1,
      volumeMm3: 1,
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 2, y: 2, z: 1 } },
    };
    const mesh = stlToMesh(meshToStl(source));
    assert.equal(mesh.triangleCount, 1);
    assert.ok(mesh.bounds.min.z >= -0.05);
    assert.ok(mesh.bounds.max.z > 0.5);
  });
});
