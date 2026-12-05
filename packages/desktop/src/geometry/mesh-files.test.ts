import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { unzipSync } from 'fflate';
import type { CompiledMesh } from './mesh.js';
import { meshTo3mf, meshToStl } from './mesh-files.js';

const triangle: CompiledMesh = {
  positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 4, 2]),
  indices: new Uint32Array([0, 1, 2]),
  triangleCount: 1,
  volumeMm3: 0,
  bounds: {
    min: { x: 0, y: 0, z: 0 },
    max: { x: 10, y: 4, z: 2 },
  },
};

describe('mesh files', () => {
  it('writes a binary STL with one triangle', () => {
    const stl = meshToStl(triangle);
    assert.equal(stl.byteLength, 84 + 50);
    const view = new DataView(stl.buffer, stl.byteOffset, stl.byteLength);
    assert.equal(view.getUint32(80, true), 1);
    assert.equal(view.getFloat32(84 + 12, true), 0);
    assert.equal(view.getFloat32(84 + 16, true), 0);
    assert.equal(view.getFloat32(84 + 20, true), 0);
  });

  it('writes a 3MF package containing the model mesh', () => {
    const archive = unzipSync(meshTo3mf(triangle));
    const model = new TextDecoder().decode(archive['3D/3dmodel.model']);
    assert.match(model, /unit="millimeter"/);
    assert.match(model, /<vertex x="0" y="0" z="0"\/>/);
    assert.match(model, /<triangle v1="0" v2="1" v3="2"\/>/);
    assert.ok(archive['[Content_Types].xml']);
    assert.ok(archive['_rels/.rels']);
  });
});
