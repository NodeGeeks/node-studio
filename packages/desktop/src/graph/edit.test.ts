import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nodeGraphSchema, printerProfileSchema, type PrinterProfile } from '@nodestudio/shared';
import { compileNodeGraph } from '../geometry/compile-graph.js';
import { defaultFdmProfile, defaultMslaProfile } from '../profiles.js';
import { createSampleGraph } from '../sample-graph.js';
import { mockNodeGraph } from '../design/mock.js';
import {
  addEdge,
  createDefaultNode,
  introducesCycle,
  layoutPositions,
  nodeTypeLabel,
  removeEdges,
  removeNodes,
  replaceNode,
} from './edit.js';

function wideNozzleResin(): PrinterProfile {
  return printerProfileSchema.parse({
    ...defaultMslaProfile,
    nozzleDiameterMm: 2.5,
    maxLayerHeightMm: 0.1,
  });
}

describe('node graph edits', () => {
  it('labels a difference as BooleanDiff and builds that node by default', () => {
    const created = createDefaultNode('BooleanDiff', defaultMslaProfile, 'diff1');
    assert.equal(created.type, 'Boolean');
    if (created.type === 'Boolean') assert.equal(created.operation, 'difference');
    assert.equal(nodeTypeLabel(created), 'BooleanDiff');
    const sample = createSampleGraph().nodes.find((node) => node.id === 'body');
    assert.ok(sample);
    assert.equal(nodeTypeLabel(sample), 'BooleanDiff');
  });

  it('sizes a new MSLA split from the bed and not the nozzle', () => {
    const profile = wideNozzleResin();
    const split = createDefaultNode('AutoSplitWithPins', profile, 'split1');
    assert.equal(nodeGraphSchema.safeParse({ nodes: [split], edges: [] }).success, true);
    assert.equal(split.type, 'AutoSplitWithPins');
    if (split.type === 'AutoSplitWithPins') {
      assert.deepEqual(split.maxSizeMm, profile.buildVolumeMm);
      assert.ok(split.pinDiameterMm < profile.nozzleDiameterMm);
    }
  });

  it('recompiles after a primitive dimension changes', async () => {
    const graph = createSampleGraph();
    const plate = graph.nodes.find((node) => node.id === 'plate');
    assert.ok(plate && plate.type === 'BasePrimitive' && plate.primitive.kind === 'box');
    const next = replaceNode(graph, 'plate', {
      ...plate,
      primitive: { ...plate.primitive, widthMm: 80 },
    });
    const before = await compileNodeGraph(graph);
    const after = await compileNodeGraph(next);
    assert.ok(before.mesh && after.mesh);
    const beforeWidth = before.mesh.bounds.max.x - before.mesh.bounds.min.x;
    const afterWidth = after.mesh.bounds.max.x - after.mesh.bounds.min.x;
    assert.ok(afterWidth > beforeWidth + 10);
  });

  it('rejects a cycle, drops edges with a node, and clears a dangling extrude profile', () => {
    const sample = createSampleGraph();
    assert.equal(introducesCycle(sample, 'part', 'plate'), true);
    assert.throws(() => addEdge(sample, { id: 'loop', source: 'part', target: 'plate' }));
    const withoutBore = removeEdges(sample, ['e-bore']);
    assert.equal(withoutBore.edges.some((edge) => edge.id === 'e-bore'), false);

    const generated = mockNodeGraph(defaultFdmProfile, 'bracket');
    assert.equal(introducesCycle(generated, 'body', 'stock'), true);
    const removed = removeNodes(generated, ['stock']);
    const body = removed.nodes.find((node) => node.id === 'body');
    assert.equal(body?.type, 'Extrude');
    if (body?.type === 'Extrude') assert.equal(body.profileNodeId, undefined);
    assert.equal(removed.edges.some((edge) => edge.source === 'stock' || edge.target === 'stock'), false);
  });

  it('lays dependent nodes to the right of their inputs', () => {
    const positions = layoutPositions(createSampleGraph());
    assert.ok((positions['body']?.x ?? 0) > (positions['plate']?.x ?? 0));
    assert.ok((positions['part']?.x ?? 0) > (positions['body']?.x ?? 0));
  });
});
