import {
  nodeGraphSchema,
  type GraphEdge,
  type GraphNode,
  type NodeGraph,
  type PrimitiveGenerator,
  type PrinterProfile,
} from '@nodestudio/shared';
import { suggestedPins } from '../geometry/process-rules.js';

export type AddableNodeKind = 'BasePrimitive' | 'Extrude' | 'Fillet' | 'BooleanDiff' | 'AutoSplitWithPins';

export function nodeTypeLabel(node: GraphNode): string {
  if (node.type === 'Boolean' && node.operation === 'difference') return 'BooleanDiff';
  if (node.type === 'Boolean') return 'Boolean';
  return node.type;
}

export function defaultPrimitive(kind: PrimitiveGenerator['kind']): PrimitiveGenerator {
  switch (kind) {
    case 'box':
      return { kind: 'box', widthMm: 20, depthMm: 16, heightMm: 8 };
    case 'cylinder':
      return { kind: 'cylinder', radiusMm: 5, heightMm: 10 };
    case 'sphere':
      return { kind: 'sphere', radiusMm: 8 };
    case 'cone':
      return { kind: 'cone', bottomRadiusMm: 6, topRadiusMm: 0, heightMm: 12 };
    case 'torus':
      return { kind: 'torus', majorRadiusMm: 10, tubeRadiusMm: 2 };
  }
}

let sequence = 0;

export function createNodeId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${sequence.toString(36)}`;
}

export function createDefaultNode(kind: AddableNodeKind, profile: PrinterProfile, id: string): GraphNode {
  switch (kind) {
    case 'BasePrimitive':
      return {
        id,
        type: 'BasePrimitive',
        name: 'Primitive',
        primitive: defaultPrimitive('box'),
        positionMm: { x: 0, y: 0, z: 4 },
        rotationDeg: { x: 0, y: 0, z: 0 },
      };
    case 'Extrude':
      return { id, type: 'Extrude', name: 'Extrude', heightMm: 8 };
    case 'Fillet':
      return { id, type: 'Fillet', name: 'Fillet', radiusMm: 1 };
    case 'BooleanDiff':
      return { id, type: 'Boolean', name: 'BooleanDiff', operation: 'difference' };
    case 'AutoSplitWithPins': {
      const pins = suggestedPins(profile);
      return {
        id,
        type: 'AutoSplitWithPins',
        name: 'Split',
        maxSizeMm: { x: profile.buildVolumeMm.x, y: profile.buildVolumeMm.y, z: profile.buildVolumeMm.z },
        pinDiameterMm: pins.pinDiameterMm,
        pinLengthMm: pins.pinLengthMm,
        pinClearanceMm: pins.pinClearanceMm,
      };
    }
  }
}

function reject(message: string): never {
  throw new Error(message);
}

function parseGraph(graph: NodeGraph): NodeGraph {
  const parsed = nodeGraphSchema.safeParse(graph);
  if (!parsed.success) {
    reject(parsed.error.issues[0]?.message ?? 'Node graph is invalid.');
  }
  return parsed.data;
}

export function replaceNode(graph: NodeGraph, nodeId: string, next: GraphNode): NodeGraph {
  if (next.id !== nodeId) reject('Node id cannot change.');
  if (!graph.nodes.some((node) => node.id === nodeId)) reject(`Node "${nodeId}" is not on the graph.`);
  return parseGraph({
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === nodeId ? next : node)),
  });
}

export function addNode(graph: NodeGraph, node: GraphNode): NodeGraph {
  return parseGraph({ ...graph, nodes: [...graph.nodes, node] });
}

function outgoingMap(graph: NodeGraph): Map<string, string[]> {
  const outgoing = new Map<string, string[]>();
  for (const node of graph.nodes) outgoing.set(node.id, []);
  for (const edge of graph.edges) outgoing.get(edge.source)?.push(edge.target);
  for (const node of graph.nodes) {
    if (node.type === 'Extrude' && node.profileNodeId !== undefined) {
      outgoing.get(node.profileNodeId)?.push(node.id);
    }
    if (node.type === 'DimensionalConstraint') outgoing.get(node.targetNodeId)?.push(node.id);
  }
  return outgoing;
}

export function introducesCycle(graph: NodeGraph, source: string, target: string): boolean {
  if (source === target) return true;
  const outgoing = outgoingMap(graph);
  const seen = new Set<string>();
  const stack = [target];
  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || seen.has(current)) continue;
    if (current === source) return true;
    seen.add(current);
    for (const next of outgoing.get(current) ?? []) stack.push(next);
  }
  return false;
}

export function addEdge(graph: NodeGraph, edge: GraphEdge): NodeGraph {
  const duplicate = graph.edges.some(
    (item) =>
      item.source === edge.source &&
      item.target === edge.target &&
      item.sourceHandle === edge.sourceHandle &&
      item.targetHandle === edge.targetHandle,
  );
  if (duplicate) return graph;
  if (introducesCycle(graph, edge.source, edge.target)) {
    reject('That connection would cycle the graph.');
  }
  return parseGraph({ ...graph, edges: [...graph.edges, edge] });
}

export function removeEdges(graph: NodeGraph, ids: readonly string[]): NodeGraph {
  const drop = new Set(ids);
  return parseGraph({
    ...graph,
    edges: graph.edges.filter((edge) => !drop.has(edge.id)),
  });
}

export function removeNodes(graph: NodeGraph, ids: readonly string[]): NodeGraph {
  const drop = new Set(ids);
  const nodes = graph.nodes
    .filter((node) => !drop.has(node.id))
    .filter((node) => node.type !== 'DimensionalConstraint' || !drop.has(node.targetNodeId))
    .map((node) => {
      if (node.type === 'Extrude' && node.profileNodeId !== undefined && drop.has(node.profileNodeId)) {
        return {
          id: node.id,
          type: 'Extrude' as const,
          ...(node.name !== undefined ? { name: node.name } : {}),
          heightMm: node.heightMm,
          ...(node.twistDeg !== undefined ? { twistDeg: node.twistDeg } : {}),
        };
      }
      return node;
    });
  const keep = new Set(nodes.map((node) => node.id));
  return parseGraph({
    ...graph,
    nodes,
    edges: graph.edges.filter((edge) => keep.has(edge.source) && keep.has(edge.target)),
  });
}

/** Column by dependency depth, row by order within that column. Canvas positions are not stored on the graph. */
export function layoutPositions(graph: NodeGraph): Record<string, { x: number; y: number }> {
  const depth = new Map<string, number>();
  for (const node of graph.nodes) depth.set(node.id, 0);
  const outgoing = outgoingMap(graph);
  for (let pass = 0; pass < graph.nodes.length; pass += 1) {
    let changed = false;
    for (const [source, targets] of outgoing) {
      const next = (depth.get(source) ?? 0) + 1;
      for (const target of targets) {
        if (next > (depth.get(target) ?? 0)) {
          depth.set(target, next);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const rows = new Map<number, number>();
  const positions: Record<string, { x: number; y: number }> = {};
  for (const node of graph.nodes) {
    const column = depth.get(node.id) ?? 0;
    const row = rows.get(column) ?? 0;
    rows.set(column, row + 1);
    positions[node.id] = { x: column * 300, y: row * 400 };
  }
  return positions;
}
