import { nodeGraphSchema, type NodeGraph } from '@nodestudio/shared';

/**
 * A plate with a through-hole and a boss, sitting on Z = 0 at the bed center.
 * The same graph is valid on the FDM bed and the smaller MSLA vat.
 */
export function createSampleGraph(): NodeGraph {
  return nodeGraphSchema.parse({
    version: 1,
    units: 'mm',
    nodes: [
      {
        id: 'plate',
        type: 'BasePrimitive',
        name: 'Plate',
        primitive: { kind: 'box', widthMm: 50, depthMm: 32, heightMm: 6 },
        positionMm: { x: 0, y: 0, z: 3 },
      },
      {
        id: 'bore',
        type: 'BasePrimitive',
        name: 'Bore',
        primitive: { kind: 'cylinder', radiusMm: 4.5, heightMm: 14 },
        positionMm: { x: 0, y: 0, z: 5 },
      },
      {
        id: 'body',
        type: 'Boolean',
        name: 'Body',
        operation: 'difference',
      },
      {
        id: 'boss',
        type: 'BasePrimitive',
        name: 'Boss',
        primitive: { kind: 'cylinder', radiusMm: 7, heightMm: 12 },
        positionMm: { x: 16, y: 0, z: 6 },
      },
      {
        id: 'part',
        type: 'Boolean',
        name: 'Part',
        operation: 'union',
      },
    ],
    edges: [
      { id: 'e-plate', source: 'plate', target: 'body', targetHandle: 'a' },
      { id: 'e-bore', source: 'bore', target: 'body', targetHandle: 'b' },
      { id: 'e-body', source: 'body', target: 'part', targetHandle: 'a' },
      { id: 'e-boss', source: 'boss', target: 'part', targetHandle: 'b' },
    ],
  });
}
