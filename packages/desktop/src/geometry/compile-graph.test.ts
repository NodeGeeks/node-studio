import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nodeGraphSchema } from '@nodestudio/shared';
import { compileNodeGraph, GraphCompileError } from './compile-graph.js';
import { createSampleGraph } from '../sample-graph.js';

function box(id: string, width: number, depth: number, height: number, z: number) {
  return {
    id,
    type: 'BasePrimitive' as const,
    primitive: { kind: 'box' as const, widthMm: width, depthMm: depth, heightMm: height },
    positionMm: { x: 0, y: 0, z },
  };
}

describe('compileNodeGraph', () => {
  it('compiles the sample plate to a solid sitting on the bed', async () => {
    const result = await compileNodeGraph(createSampleGraph());
    assert.ok(result.mesh);
    assert.ok(result.mesh.triangleCount > 20);
    assert.ok(result.mesh.volumeMm3 > 9_000 && result.mesh.volumeMm3 < 13_000);
    assert.ok(result.mesh.bounds.min.z >= -0.05);
    assert.ok(result.mesh.bounds.max.z < 20);
    assert.ok(result.mesh.bounds.min.x >= -30 && result.mesh.bounds.max.x <= 30);
  });

  it('cuts a hole with a boolean difference', async () => {
    const solid = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [box('plate', 40, 20, 8, 4)],
        edges: [],
      }),
    );
    const holed = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          box('plate', 40, 20, 8, 4),
          {
            id: 'hole',
            type: 'BasePrimitive',
            primitive: { kind: 'cylinder', radiusMm: 2.5, heightMm: 12 },
            positionMm: { x: 0, y: 0, z: 4 },
          },
          { id: 'diff', type: 'Boolean', operation: 'difference' },
        ],
        edges: [
          { id: 'e1', source: 'plate', target: 'diff', targetHandle: 'a' },
          { id: 'e2', source: 'hole', target: 'diff', targetHandle: 'b' },
        ],
      }),
    );
    assert.ok(solid.mesh && holed.mesh);
    assert.ok(holed.mesh.volumeMm3 < solid.mesh.volumeMm3 - 50);
  });

  it('builds a torus and an extrusion', async () => {
    const torus = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          {
            id: 'ring',
            type: 'BasePrimitive',
            primitive: { kind: 'torus', majorRadiusMm: 10, tubeRadiusMm: 3 },
            positionMm: { x: 0, y: 0, z: 3 },
          },
        ],
        edges: [],
      }),
    );
    assert.ok(torus.mesh);
    assert.ok(torus.mesh.volumeMm3 > 1_200 && torus.mesh.volumeMm3 < 2_200);

    const extruded = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          box('profile', 10, 10, 2, 1),
          { id: 'pad', type: 'Extrude', profileNodeId: 'profile', heightMm: 4 },
        ],
        edges: [],
      }),
    );
    assert.ok(extruded.mesh);
    assert.ok(Math.abs(extruded.mesh.volumeMm3 - 400) < 20);
  });

  it('scales a box down to a max width', async () => {
    const result = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          box('base', 40, 20, 8, 4),
          {
            id: 'limit',
            type: 'DimensionalConstraint',
            targetNodeId: 'base',
            axis: 'width',
            relation: 'max',
            valueMm: 20,
          },
        ],
        edges: [],
      }),
    );
    assert.ok(result.mesh);
    const width = result.mesh.bounds.max.x - result.mesh.bounds.min.x;
    const depth = result.mesh.bounds.max.y - result.mesh.bounds.min.y;
    assert.ok(Math.abs(width - 20) < 0.2);
    assert.ok(Math.abs(depth - 20) < 0.2);
    assert.ok(result.notices.some((notice) => notice.code === 'constraint-scaled'));
  });

  it('passes a fillet through and says manifold-3d cannot fillet edges', async () => {
    const plain = await compileNodeGraph(
      nodeGraphSchema.parse({ nodes: [box('base', 20, 10, 6, 3)], edges: [] }),
    );
    const filleted = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [box('base', 20, 10, 6, 3), { id: 'round', type: 'Fillet', radiusMm: 1 }],
        edges: [{ id: 'e1', source: 'base', target: 'round' }],
      }),
    );
    assert.ok(plain.mesh && filleted.mesh);
    assert.ok(Math.abs(plain.mesh.volumeMm3 - filleted.mesh.volumeMm3) < 1);
    assert.ok(filleted.notices.some((notice) => notice.code === 'fillet-passthrough'));
  });

  it('splits a part that exceeds the node limit and adds pins', async () => {
    const result = await compileNodeGraph(
      nodeGraphSchema.parse({
        nodes: [
          box('bar', 300, 20, 10, 5),
          {
            id: 'split',
            type: 'AutoSplitWithPins',
            maxSizeMm: { x: 100, y: 100, z: 100 },
            pinDiameterMm: 4,
            pinLengthMm: 6,
            pinClearanceMm: 0.2,
          },
        ],
        edges: [{ id: 'e1', source: 'bar', target: 'split' }],
      }),
    );
    assert.ok(result.mesh);
    assert.ok(result.mesh.volumeMm3 < 300 * 20 * 10);
    assert.ok(result.mesh.volumeMm3 > 50_000);
    const split = result.notices.find((notice) => notice.code === 'auto-split');
    assert.ok(split);
    assert.match(split.message, /3 pieces/);
  });

  it('rejects a cycle before compiling and rejects a bad graph', async () => {
    await assert.rejects(
      () =>
        compileNodeGraph({
          nodes: [
            { id: 'a', type: 'Fillet', radiusMm: 1 },
            { id: 'b', type: 'Fillet', radiusMm: 1 },
          ],
          edges: [
            { id: 'e1', source: 'a', target: 'b' },
            { id: 'e2', source: 'b', target: 'a' },
          ],
        }),
      GraphCompileError,
    );
    await assert.rejects(() => compileNodeGraph({ nodes: [], edges: [{ id: 'e', source: 'missing', target: 'gone' }] }));
  });
});
