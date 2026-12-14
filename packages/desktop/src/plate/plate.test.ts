import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileNodeGraph } from '../geometry/compile-graph.js';
import type { MeshBounds } from '../geometry/mesh.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import {
  addPlateModel,
  clampOffset,
  createInitialPlate,
  deleteModel,
  duplicateModel,
  mergeMeshes,
  modelScale,
  moveModel,
  orientedBounds,
  placeOnPlate,
  placedMesh,
  plateFromSaved,
  rotateModelZ,
  scaleModel,
  selectModel,
  transformMesh,
} from './plate.js';
import { createSampleGraph } from '../sample-graph.js';
import { catalogBounds, createCatalogModel, sampleKinds } from './samples.js';

const box: MeshBounds = {
  min: { x: -10, y: -10, z: 0 },
  max: { x: 10, y: 10, z: 20 },
};

describe('plate selection and delete', () => {
  it('selects a model and ignores an unknown id', () => {
    const plate = createInitialPlate();
    const selected = selectModel(plate, 'sample-plate');
    assert.equal(selected.selectedId, 'sample-plate');
    assert.equal(selectModel(plate, 'missing').selectedId, 'sample-plate');
    assert.equal(selectModel(selected, null).selectedId, null);
  });

  it('deletes the selected model and leaves the others', () => {
    const start = createInitialPlate();
    const withSphere = addPlateModel(
      start,
      createCatalogModel('sphere', 'sphere'),
      catalogBounds('sphere'),
      defaultFdmProfile.buildVolumeMm,
    );
    assert.equal(withSphere.selectedId, 'sphere');
    assert.equal(withSphere.models.length, 2);
    const deleted = deleteModel(withSphere, 'sphere');
    assert.equal(deleted.models.length, 1);
    assert.equal(deleted.models[0]?.id, 'sample-plate');
    assert.equal(deleted.selectedId, null);
    assert.equal(deleteModel(deleted, 'sphere'), deleted);
  });
});

describe('plate move', () => {
  it('drags inside an FDM bed and stops at the edge', () => {
    const volume = defaultFdmProfile.buildVolumeMm;
    const inside = clampOffset(box, { x: 12, y: -8 }, volume);
    assert.deepEqual(inside, { x: 12, y: -8 });
    const pushed = clampOffset(box, { x: 1000, y: -1000 }, volume);
    assert.equal(pushed.x, 100);
    assert.equal(pushed.y, -100);
    const plate = moveModel(createInitialPlate(), 'sample-plate', { x: 1000, y: 40 }, box, volume);
    assert.deepEqual(plate.models[0]?.offsetMm, { x: 100, y: 40 });
    assert.equal(plate.selectedId, 'sample-plate');
  });

  it('keeps a move inside the smaller MSLA vat', () => {
    const volume = defaultMslaProfile.buildVolumeMm;
    assert.deepEqual(volume, { x: 150, y: 80, z: 175 });
    const pushed = clampOffset(box, { x: 1000, y: 1000 }, volume);
    assert.equal(pushed.x, 65);
    assert.equal(pushed.y, 30);
    const plate = moveModel(createInitialPlate(), 'sample-plate', pushed, box, volume);
    const placed = plate.models[0]?.offsetMm;
    assert.ok(placed);
    assert.ok(placed.x + box.max.x <= volume.x / 2);
    assert.ok(placed.y + box.max.y <= volume.y / 2);
    assert.ok(placed.x + box.min.x >= -volume.x / 2);
    assert.ok(placed.y + box.min.y >= -volume.y / 2);
  });

  it('centers a model that is larger than the bed', () => {
    const oversized: MeshBounds = {
      min: { x: 0, y: -20, z: 0 },
      max: { x: 300, y: 20, z: 10 },
    };
    const offset = clampOffset(oversized, { x: 40, y: 5 }, defaultFdmProfile.buildVolumeMm);
    assert.equal(offset.x, -150);
    assert.equal(offset.y, 5);
  });

  it('shifts exported vertices by the plate offset', () => {
    const mesh = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]),
      indices: new Uint32Array([0, 1, 2]),
      triangleCount: 1,
      volumeMm3: 1,
      bounds: box,
    };
    const placed = placedMesh(mesh, { x: 5, y: -3 });
    assert.equal(placed.positions[0], 5);
    assert.equal(placed.positions[1], -3);
    assert.equal(placed.bounds.max.x, 15);
    const merged = mergeMeshes([mesh, placed]);
    assert.equal(merged?.triangleCount, 2);
    assert.equal(merged?.bounds.min.y, -13);
    assert.equal(merged?.bounds.max.x, 15);
  });

  it('loads a legacy single-graph project as one model', () => {
    const legacy = plateFromSaved(createSampleGraph(), undefined);
    assert.equal(legacy.selectedId, 'opened-part');
    assert.equal(legacy.models.length, 1);
    assert.deepEqual(plateFromSaved(createSampleGraph(), []).models, []);
  });

  it('does not move a missing model', () => {
    const plate = createInitialPlate();
    assert.equal(moveModel(plate, 'missing', { x: 4, y: 4 }, box, defaultFdmProfile.buildVolumeMm), plate);
  });
});

function insideVolume(
  bounds: MeshBounds,
  model: { offsetMm: { x: number; y: number }; rotationZDeg?: number; uniformScale?: number },
  volume: { x: number; y: number; z: number },
): boolean {
  const oriented = orientedBounds(bounds, model.rotationZDeg ?? 0, model.uniformScale ?? 1);
  const minX = oriented.min.x + model.offsetMm.x;
  const maxX = oriented.max.x + model.offsetMm.x;
  const minY = oriented.min.y + model.offsetMm.y;
  const maxY = oriented.max.y + model.offsetMm.y;
  return (
    minX >= -volume.x / 2 - 0.05 &&
    maxX <= volume.x / 2 + 0.05 &&
    minY >= -volume.y / 2 - 0.05 &&
    maxY <= volume.y / 2 + 0.05 &&
    oriented.max.z <= volume.z + 0.05
  );
}

describe('plate duplicate, rotate, and scale', () => {
  const wide: MeshBounds = {
    min: { x: -30, y: -8, z: 0 },
    max: { x: 30, y: 8, z: 12 },
  };

  it('duplicates a model inside an FDM bed and an MSLA vat', () => {
    for (const volume of [defaultFdmProfile.buildVolumeMm, defaultMslaProfile.buildVolumeMm]) {
      const plate = moveModel(createInitialPlate(), 'sample-plate', { x: 40, y: 0 }, wide, volume);
      const copied = duplicateModel(plate, 'sample-plate', wide, volume);
      assert.equal(copied.models.length, 2);
      assert.equal(copied.selectedId, 'sample-plate-copy');
      const source = copied.models[0];
      const copy = copied.models[1];
      assert.ok(source && copy);
      assert.notEqual(source.graph, copy.graph);
      assert.notEqual(source.graph.nodes, copy.graph.nodes);
      assert.equal(copy.name.startsWith('Copy of '), true);
      assert.ok(insideVolume(wide, source, volume));
      assert.ok(insideVolume(wide, copy, volume));
    }
  });

  it('rotates about Z and clamps a long part inside the MSLA vat', () => {
    const long: MeshBounds = {
      min: { x: -50, y: -8, z: 0 },
      max: { x: 50, y: 8, z: 20 },
    };
    const volume = defaultMslaProfile.buildVolumeMm;
    const turned = rotateModelZ(createInitialPlate(), 'sample-plate', long, volume);
    const model = turned.models[0];
    assert.ok(model);
    assert.equal(model.rotationZDeg, 90);
    assert.ok(modelScale(model) < 1);
    assert.ok(insideVolume(long, model, volume));
    const squared = rotateModelZ(turned, 'sample-plate', long, volume, 270);
    assert.equal(squared.models[0]?.rotationZDeg, 0);
  });

  it('scales uniformly and stops at the FDM and MSLA build volumes', () => {
    const volume = defaultFdmProfile.buildVolumeMm;
    const grown = scaleModel(createInitialPlate(), 'sample-plate', 20, box, volume);
    const model = grown.models[0];
    assert.ok(model);
    assert.equal(model.uniformScale, 11);
    assert.ok(insideVolume(box, model, volume));
    const resin = scaleModel(createInitialPlate(), 'sample-plate', 10, box, defaultMslaProfile.buildVolumeMm);
    const msla = resin.models[0];
    assert.ok(msla);
    assert.equal(msla.uniformScale, 4);
    assert.ok(insideVolume(box, msla, defaultMslaProfile.buildVolumeMm));
    const mesh = {
      positions: new Float32Array([-10, -10, 0, 10, -10, 0, 0, 10, 20]),
      indices: new Uint32Array([0, 1, 2]),
      triangleCount: 1,
      volumeMm3: 8,
      bounds: box,
    };
    assert.equal(transformMesh(mesh, 0, 1), mesh);
    const placed = placeOnPlate(mesh, { ...model, graph: createInitialPlate().models[0]!.graph, id: 'sample-plate', name: 'Sample plate' });
    assert.ok(Math.abs((placed.bounds.max.x ?? 0) - (box.max.x * 11 + model.offsetMm.x)) < 0.05);
  });
});

describe('catalog models', () => {
  for (const kind of sampleKinds) {
    it(`compiles the ${kind} graph onto the bed`, async () => {
      const model = createCatalogModel(kind, kind);
      const result = await compileNodeGraph(model.graph);
      assert.ok(result.mesh, result.notices.map((notice) => notice.message).join('; '));
      const { bounds } = result.mesh;
      assert.ok(bounds.min.z >= -0.5, `min z ${bounds.min.z}`);
      assert.ok(bounds.max.z > 5 && bounds.max.z < 50, `max z ${bounds.max.z}`);
      assert.ok(bounds.max.x - bounds.min.x < 80, `width ${bounds.max.x - bounds.min.x}`);
      assert.ok(bounds.max.y - bounds.min.y < 40, `depth ${bounds.max.y - bounds.min.y}`);
      const msla = defaultMslaProfile.buildVolumeMm;
      const placed = clampOffset(bounds, { x: 0, y: 0 }, msla);
      const minX = bounds.min.x + placed.x;
      const maxX = bounds.max.x + placed.x;
      const minY = bounds.min.y + placed.y;
      const maxY = bounds.max.y + placed.y;
      assert.ok(minX >= -msla.x / 2 - 0.05 && maxX <= msla.x / 2 + 0.05);
      assert.ok(minY >= -msla.y / 2 - 0.05 && maxY <= msla.y / 2 + 0.05);
    });
  }
});
