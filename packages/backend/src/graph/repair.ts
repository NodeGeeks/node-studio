import type {
  BuildVolumeMm,
  ConstraintAxis,
  GraphNode,
  NodeGraph,
  PrimitiveGenerator,
  PrinterProfile,
} from '@nodestudio/shared';
import { nodeGraphSchema } from '@nodestudio/shared';
import { alignmentPins, featureFloor, roundMm, type FeatureFloor } from '../hardware.js';

interface Aabb {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/**
 * Make a model-emitted graph printable on the active printer.
 *
 * FDM thin features are clamped up to `2 * nozzleDiameterMm`.
 * MSLA features are clamped to one XY pixel and the minimum layer height, not the nozzle.
 * Parts whose bounding box exceeds `buildVolumeMm` (the bed or the resin vat) keep
 * their size and gain an `AutoSplitWithPins` node.
 * Positions, split limits, and dimensional constraints that fall outside the
 * volume are clamped back onto the machine.
 * Difference tools grow by `clearanceToleranceMm` so mating parts have a gap.
 */
export function repairNodeGraph(graph: NodeGraph, profile: PrinterProfile): NodeGraph {
  const next = structuredClone(graph) as NodeGraph;
  const floor = featureFloor(profile);
  const used = new Set<string>([...next.nodes.map((node) => node.id), ...next.edges.map((edge) => edge.id)]);

  for (const node of next.nodes) {
    if (node.type === 'BasePrimitive') {
      enforceFeatureSize(node.primitive, floor);
    }
  }

  expandDifferenceTools(next, profile.clearanceToleranceMm);

  for (const node of next.nodes) {
    if (node.type === 'BasePrimitive' && node.primitive.kind === 'torus') {
      separateTorus(node.primitive, floor);
    }
    if (node.type === 'DimensionalConstraint') {
      clampConstraint(node, profile, floor);
    }
    if (node.type === 'AutoSplitWithPins') {
      clampSplit(node, profile);
    }
  }

  const bounds = graphAabb(next);
  if (bounds) {
    const delta = placementDelta(bounds, profile.buildVolumeMm);
    if (delta.x !== 0 || delta.y !== 0 || delta.z !== 0) {
      for (const node of next.nodes) {
        if (node.type !== 'BasePrimitive') continue;
        node.positionMm = {
          x: roundMm(node.positionMm.x + delta.x),
          y: roundMm(node.positionMm.y + delta.y),
          z: roundMm(node.positionMm.z + delta.z),
        };
      }
    }

    const placed = graphAabb(next);
    if (placed && exceedsVolume(placed, profile.buildVolumeMm)) {
      ensureSplit(next, profile, used);
    }
  }

  const parsed = nodeGraphSchema.safeParse(next);
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join('; ');
    throw new Error(`Repaired node graph is invalid: ${message}`);
  }
  return parsed.data;
}

function enforceFeatureSize(primitive: PrimitiveGenerator, floor: FeatureFloor): void {
  const minPlanRadius = roundMm(floor.minXyMm / 2);
  const minSectionRadius = roundMm(Math.max(floor.minXyMm, floor.minZMm) / 2);
  const raise = (value: number, minimum: number): number => (value + 1e-9 < minimum ? roundMm(minimum) : value);

  switch (primitive.kind) {
    case 'box':
      primitive.widthMm = raise(primitive.widthMm, floor.minXyMm);
      primitive.depthMm = raise(primitive.depthMm, floor.minXyMm);
      primitive.heightMm = raise(primitive.heightMm, floor.minZMm);
      break;
    case 'cylinder':
      primitive.radiusMm = raise(primitive.radiusMm, minPlanRadius);
      primitive.heightMm = raise(primitive.heightMm, floor.minZMm);
      break;
    case 'sphere':
      primitive.radiusMm = raise(primitive.radiusMm, minSectionRadius);
      break;
    case 'cone':
      primitive.bottomRadiusMm = raise(primitive.bottomRadiusMm, minPlanRadius);
      primitive.heightMm = raise(primitive.heightMm, floor.minZMm);
      if (primitive.topRadiusMm > 0) {
        primitive.topRadiusMm = raise(primitive.topRadiusMm, minPlanRadius);
      }
      break;
    case 'torus':
      primitive.tubeRadiusMm = raise(primitive.tubeRadiusMm, minSectionRadius);
      separateTorus(primitive, floor);
      break;
    default: {
      const unreachable: never = primitive;
      return unreachable;
    }
  }
}

function separateTorus(primitive: Extract<PrimitiveGenerator, { kind: 'torus' }>, floor: FeatureFloor): void {
  const gap = roundMm(Math.max(floor.minXyMm, floor.minZMm));
  if (primitive.tubeRadiusMm >= primitive.majorRadiusMm) {
    primitive.majorRadiusMm = roundMm(Math.min(5_000, primitive.tubeRadiusMm + gap));
  }
}

function expandDifferenceTools(graph: NodeGraph, clearanceMm: number): void {
  const incoming = new Map<string, { source: string; handle?: string }[]>();
  for (const edge of graph.edges) {
    const list = incoming.get(edge.target) ?? [];
    list.push({ source: edge.source, handle: edge.targetHandle });
    incoming.set(edge.target, list);
  }

  const toolIds = new Set<string>();
  for (const node of graph.nodes) {
    if (node.type !== 'Boolean' || node.operation !== 'difference') continue;
    const inputs = incoming.get(node.id) ?? [];
    const labeled = inputs.filter((input) => input.handle === 'b' || input.handle === 'tool');
    const tools = labeled.length > 0 ? labeled : inputs.slice(1);
    for (const tool of tools) toolIds.add(tool.source);
  }

  for (const node of graph.nodes) {
    if (node.type !== 'BasePrimitive' || !toolIds.has(node.id)) continue;
    expandPrimitive(node.primitive, clearanceMm);
  }
}

function expandPrimitive(primitive: PrimitiveGenerator, clearanceMm: number): void {
  const add = (value: number): number => roundMm(Math.min(5_000, value + clearanceMm));
  switch (primitive.kind) {
    case 'box':
      primitive.widthMm = add(primitive.widthMm);
      primitive.depthMm = add(primitive.depthMm);
      primitive.heightMm = add(primitive.heightMm);
      break;
    case 'cylinder':
      primitive.radiusMm = add(primitive.radiusMm);
      primitive.heightMm = add(primitive.heightMm);
      break;
    case 'sphere':
      primitive.radiusMm = add(primitive.radiusMm);
      break;
    case 'cone':
      primitive.bottomRadiusMm = add(primitive.bottomRadiusMm);
      primitive.heightMm = add(primitive.heightMm);
      if (primitive.topRadiusMm > 0) primitive.topRadiusMm = add(primitive.topRadiusMm);
      break;
    case 'torus':
      primitive.tubeRadiusMm = add(primitive.tubeRadiusMm);
      if (primitive.tubeRadiusMm >= primitive.majorRadiusMm) {
        primitive.majorRadiusMm = roundMm(Math.min(5_000, primitive.tubeRadiusMm + clearanceMm));
      }
      break;
    default: {
      const unreachable: never = primitive;
      return unreachable;
    }
  }
}

function clampConstraint(
  node: Extract<GraphNode, { type: 'DimensionalConstraint' }>,
  profile: PrinterProfile,
  floor: FeatureFloor,
): void {
  const cap = axisCap(node.axis, profile.buildVolumeMm);
  const minimum = axisFloor(node.axis, floor);
  let value = node.valueMm;
  if (value > cap) value = cap;
  if ((node.relation === 'eq' || node.relation === 'min') && value < minimum) value = Math.min(cap, minimum);
  node.valueMm = roundMm(value);
}

function axisFloor(axis: ConstraintAxis, floor: FeatureFloor): number {
  switch (axis) {
    case 'radius':
      return roundMm(floor.minXyMm / 2);
    case 'z':
    case 'height':
      return floor.minZMm;
    case 'x':
    case 'y':
    case 'width':
    case 'depth':
    case 'diameter':
      return floor.minXyMm;
    default: {
      const unreachable: never = axis;
      return unreachable;
    }
  }
}

function axisCap(axis: ConstraintAxis, volume: BuildVolumeMm): number {
  switch (axis) {
    case 'x':
    case 'width':
      return volume.x;
    case 'y':
    case 'depth':
      return volume.y;
    case 'z':
    case 'height':
      return volume.z;
    case 'diameter':
      return Math.min(volume.x, volume.y, volume.z);
    case 'radius':
      return roundMm(Math.min(volume.x, volume.y, volume.z) / 2);
    default: {
      const unreachable: never = axis;
      return unreachable;
    }
  }
}

function clampSplit(node: Extract<GraphNode, { type: 'AutoSplitWithPins' }>, profile: PrinterProfile): void {
  const volume = profile.buildVolumeMm;
  node.maxSizeMm = {
    x: roundMm(Math.min(node.maxSizeMm.x, volume.x)),
    y: roundMm(Math.min(node.maxSizeMm.y, volume.y)),
    z: roundMm(Math.min(node.maxSizeMm.z, volume.z)),
  };
  const pins = alignmentPins(profile);
  const minAxis = Math.min(node.maxSizeMm.x, node.maxSizeMm.y, node.maxSizeMm.z);
  if (!(node.pinDiameterMm > 0) || node.pinDiameterMm >= minAxis || node.pinDiameterMm > 25) {
    node.pinDiameterMm = pins.pinDiameterMm;
  }
  if (!(node.pinLengthMm > 0) || node.pinLengthMm > 80) {
    node.pinLengthMm = pins.pinLengthMm;
  }
  if (node.pinClearanceMm < 0 || node.pinClearanceMm > 2) {
    node.pinClearanceMm = pins.pinClearanceMm;
  }
}

function ensureSplit(graph: NodeGraph, profile: PrinterProfile, used: Set<string>): void {
  const existing = graph.nodes.find((node) => node.type === 'AutoSplitWithPins');
  if (existing && existing.type === 'AutoSplitWithPins') {
    clampSplit(existing, profile);
    connectSplit(graph, existing.id, used);
    return;
  }

  const pins = alignmentPins(profile);
  const id = nextId(used, 'autosplit');
  graph.nodes.push({
    id,
    type: 'AutoSplitWithPins',
    name: 'Build volume split',
    maxSizeMm: {
      x: profile.buildVolumeMm.x,
      y: profile.buildVolumeMm.y,
      z: profile.buildVolumeMm.z,
    },
    pinDiameterMm: pins.pinDiameterMm,
    pinLengthMm: pins.pinLengthMm,
    pinClearanceMm: pins.pinClearanceMm,
  });
  connectSplit(graph, id, used);
}

function connectSplit(graph: NodeGraph, splitId: string, used: Set<string>): void {
  if (graph.edges.some((edge) => edge.target === splitId)) return;
  const terminals = graph.nodes.filter(
    (node) => node.id !== splitId && !graph.edges.some((edge) => edge.source === node.id),
  );
  const sources = terminals.length > 0 ? terminals : graph.nodes.filter((node) => node.id !== splitId).slice(-1);
  for (const source of sources) {
    graph.edges.push({
      id: nextId(used, 'edge'),
      source: source.id,
      target: splitId,
    });
  }
}

function nextId(used: Set<string>, prefix: string): string {
  let n = 1;
  let id = `${prefix}-${n}`;
  while (used.has(id)) {
    n += 1;
    id = `${prefix}-${n}`;
  }
  used.add(id);
  return id;
}

function graphAabb(graph: NodeGraph): Aabb | null {
  let bounds: Aabb | null = null;
  const primitives = new Map<string, Extract<GraphNode, { type: 'BasePrimitive' }>>();

  for (const node of graph.nodes) {
    if (node.type !== 'BasePrimitive') continue;
    primitives.set(node.id, node);
    bounds = unionAabb(bounds, primitiveAabb(node));
  }

  for (const node of graph.nodes) {
    if (node.type !== 'Extrude' || node.profileNodeId === undefined) continue;
    const profile = primitives.get(node.profileNodeId);
    if (!profile) continue;
    const base = primitiveAabb(profile);
    bounds = unionAabb(bounds, {
      minX: base.minX,
      maxX: base.maxX,
      minY: base.minY,
      maxY: base.maxY,
      minZ: base.maxZ,
      maxZ: base.maxZ + node.heightMm,
    });
  }

  return bounds;
}

function primitiveAabb(node: Extract<GraphNode, { type: 'BasePrimitive' }>): Aabb {
  const primitive = node.primitive;
  let half: Vec3;
  switch (primitive.kind) {
    case 'box':
      half = { x: primitive.widthMm / 2, y: primitive.depthMm / 2, z: primitive.heightMm / 2 };
      break;
    case 'cylinder':
      half = { x: primitive.radiusMm, y: primitive.radiusMm, z: primitive.heightMm / 2 };
      break;
    case 'sphere':
      half = { x: primitive.radiusMm, y: primitive.radiusMm, z: primitive.radiusMm };
      break;
    case 'cone': {
      const radius = Math.max(primitive.bottomRadiusMm, primitive.topRadiusMm);
      half = { x: radius, y: radius, z: primitive.heightMm / 2 };
      break;
    }
    case 'torus': {
      const reach = primitive.majorRadiusMm + primitive.tubeRadiusMm;
      half = { x: reach, y: reach, z: primitive.tubeRadiusMm };
      break;
    }
    default: {
      const unreachable: never = primitive;
      return unreachable;
    }
  }
  return rotatedBox(node.positionMm, half, node.rotationDeg);
}

function rotatedBox(center: Vec3, half: Vec3, rotationDeg: Vec3): Aabb {
  const signs = [-1, 1] as const;
  let bounds: Aabb | null = null;
  for (const sx of signs) {
    for (const sy of signs) {
      for (const sz of signs) {
        const rotated = rotate(
          { x: sx * half.x, y: sy * half.y, z: sz * half.z },
          rotationDeg,
        );
        const point = {
          minX: center.x + rotated.x,
          maxX: center.x + rotated.x,
          minY: center.y + rotated.y,
          maxY: center.y + rotated.y,
          minZ: center.z + rotated.z,
          maxZ: center.z + rotated.z,
        };
        bounds = unionAabb(bounds, point);
      }
    }
  }
  return bounds ?? { minX: center.x, maxX: center.x, minY: center.y, maxY: center.y, minZ: center.z, maxZ: center.z };
}

function rotate(offset: Vec3, rotationDeg: Vec3): Vec3 {
  const rx = (rotationDeg.x * Math.PI) / 180;
  const ry = (rotationDeg.y * Math.PI) / 180;
  const rz = (rotationDeg.z * Math.PI) / 180;
  let { x, y, z } = offset;

  const y1 = y * Math.cos(rx) - z * Math.sin(rx);
  const z1 = y * Math.sin(rx) + z * Math.cos(rx);
  y = y1;
  z = z1;

  const x2 = x * Math.cos(ry) + z * Math.sin(ry);
  const z2 = -x * Math.sin(ry) + z * Math.cos(ry);
  x = x2;
  z = z2;

  const x3 = x * Math.cos(rz) - y * Math.sin(rz);
  const y3 = x * Math.sin(rz) + y * Math.cos(rz);
  return { x: x3, y: y3, z };
}

function unionAabb(left: Aabb | null, right: Aabb): Aabb {
  if (!left) return right;
  return {
    minX: Math.min(left.minX, right.minX),
    minY: Math.min(left.minY, right.minY),
    minZ: Math.min(left.minZ, right.minZ),
    maxX: Math.max(left.maxX, right.maxX),
    maxY: Math.max(left.maxY, right.maxY),
    maxZ: Math.max(left.maxZ, right.maxZ),
  };
}

function exceedsVolume(bounds: Aabb, volume: BuildVolumeMm): boolean {
  return (
    bounds.maxX - bounds.minX > volume.x + 1e-6 ||
    bounds.maxY - bounds.minY > volume.y + 1e-6 ||
    bounds.maxZ - bounds.minZ > volume.z + 1e-6
  );
}

function placementDelta(bounds: Aabb, volume: BuildVolumeMm): Vec3 {
  return {
    x: axisDelta(bounds.minX, bounds.maxX, volume.x),
    y: axisDelta(bounds.minY, bounds.maxY, volume.y),
    z: axisDelta(bounds.minZ, bounds.maxZ, volume.z),
  };
}

function axisDelta(min: number, max: number, limit: number): number {
  const size = max - min;
  if (size > limit) return min < 0 ? -min : 0;
  if (min < 0) return -min;
  if (max > limit) return limit - max;
  return 0;
}
