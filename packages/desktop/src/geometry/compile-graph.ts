import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import {
  nodeGraphSchema,
  type BooleanOp,
  type GraphNode,
  type NodeGraph,
  type PrimitiveGenerator,
} from '@nodestudio/shared';
import { withManifold } from './manifold-runtime.js';
import type { CompiledMesh, GeometryNotice } from './mesh.js';

export class GraphCompileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GraphCompileError';
  }
}

export interface CompileResult {
  mesh: CompiledMesh | null;
  notices: GeometryNotice[];
}

type Axis = 0 | 1 | 2;

interface PinSpec {
  diameter: number;
  length: number;
  clearance: number;
}

interface SplitStats {
  pins: number;
  skippedPins: number;
}

class Session {
  private readonly solids = new Set<Manifold>();
  private readonly sections = new Set<CrossSection>();

  constructor(private readonly wasm: ManifoldToplevel) {}

  get Manifold(): ManifoldToplevel['Manifold'] {
    return this.wasm.Manifold;
  }

  get CrossSection(): ManifoldToplevel['CrossSection'] {
    return this.wasm.CrossSection;
  }

  track(solid: Manifold): Manifold {
    this.solids.add(solid);
    return solid;
  }

  trackSection(section: CrossSection): CrossSection {
    this.sections.add(section);
    return section;
  }

  /** Independent solid so a later transform cannot mutate a shared node output. */
  clone(solid: Manifold): Manifold {
    return this.track(this.Manifold.ofMesh(solid.getMesh()));
  }

  dispose(): void {
    for (const section of this.sections) section.delete();
    for (const solid of this.solids) solid.delete();
    this.sections.clear();
    this.solids.clear();
  }
}

function nodeLabel(node: GraphNode): string {
  return node.name ?? node.id;
}

function evaluationOrder(graph: NodeGraph): string[] {
  const outgoing = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const node of graph.nodes) {
    outgoing.set(node.id, []);
    indegree.set(node.id, 0);
  }

  const link = (source: string, target: string): void => {
    const list = outgoing.get(source);
    if (!list || !indegree.has(target)) return;
    list.push(target);
    indegree.set(target, (indegree.get(target) ?? 0) + 1);
  };

  for (const edge of graph.edges) link(edge.source, edge.target);
  for (const node of graph.nodes) {
    if (node.type === 'Extrude' && node.profileNodeId !== undefined) link(node.profileNodeId, node.id);
    if (node.type === 'DimensionalConstraint') link(node.targetNodeId, node.id);
  }

  const queue = [...indegree.entries()]
    .filter(([, degree]) => degree === 0)
    .map(([id]) => id)
    .sort();
  const ordered: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift();
    if (id === undefined) break;
    ordered.push(id);
    for (const target of outgoing.get(id) ?? []) {
      const degree = (indegree.get(target) ?? 1) - 1;
      indegree.set(target, degree);
      if (degree === 0) {
        queue.push(target);
        queue.sort();
      }
    }
  }

  if (ordered.length !== graph.nodes.length) {
    throw new GraphCompileError('Node graph has a cycle.');
  }
  return ordered;
}

function consumedIds(graph: NodeGraph): Set<string> {
  const ids = new Set<string>();
  for (const edge of graph.edges) ids.add(edge.source);
  for (const node of graph.nodes) {
    if (node.type === 'Extrude' && node.profileNodeId !== undefined) ids.add(node.profileNodeId);
    if (node.type === 'DimensionalConstraint') ids.add(node.targetNodeId);
  }
  return ids;
}

function sectionFromPrimitive(primitive: PrimitiveGenerator, session: Session): CrossSection {
  const { CrossSection } = session;
  switch (primitive.kind) {
    case 'box':
      return session.trackSection(CrossSection.square([primitive.widthMm, primitive.depthMm], true));
    case 'cylinder':
    case 'sphere':
      return session.trackSection(CrossSection.circle(primitive.radiusMm));
    case 'cone':
      return session.trackSection(CrossSection.circle(primitive.bottomRadiusMm));
    case 'torus': {
      const outer = session.trackSection(CrossSection.circle(primitive.majorRadiusMm + primitive.tubeRadiusMm));
      const innerRadius = primitive.majorRadiusMm - primitive.tubeRadiusMm;
      if (innerRadius <= 0) return outer;
      const inner = session.trackSection(CrossSection.circle(innerRadius));
      return session.trackSection(CrossSection.difference(outer, inner));
    }
  }
}

function buildPrimitive(node: Extract<GraphNode, { type: 'BasePrimitive' }>, session: Session): Manifold {
  const { Manifold, CrossSection } = session;
  const primitive = node.primitive;
  let solid: Manifold;
  switch (primitive.kind) {
    case 'box':
      solid = session.track(
        Manifold.cube([primitive.widthMm, primitive.depthMm, primitive.heightMm], true),
      );
      break;
    case 'cylinder':
      solid = session.track(
        Manifold.cylinder(primitive.heightMm, primitive.radiusMm, primitive.radiusMm, undefined, true),
      );
      break;
    case 'sphere':
      solid = session.track(Manifold.sphere(primitive.radiusMm));
      break;
    case 'cone':
      solid = session.track(
        Manifold.cylinder(
          primitive.heightMm,
          primitive.bottomRadiusMm,
          primitive.topRadiusMm,
          undefined,
          true,
        ),
      );
      break;
    case 'torus': {
      const tube = session.trackSection(CrossSection.circle(primitive.tubeRadiusMm));
      const offset = session.trackSection(tube.translate([primitive.majorRadiusMm, 0]));
      solid = session.track(offset.revolve());
      break;
    }
  }

  const rotation = node.rotationDeg;
  if (rotation.x !== 0 || rotation.y !== 0 || rotation.z !== 0) {
    solid = session.track(solid.rotate([rotation.x, rotation.y, rotation.z]));
  }
  const position = node.positionMm;
  if (position.x !== 0 || position.y !== 0 || position.z !== 0) {
    solid = session.track(solid.translate([position.x, position.y, position.z]));
  }
  return solid;
}

function inputSolids(
  graph: NodeGraph,
  nodeId: string,
  solids: Map<string, Manifold | null>,
  session: Session,
): Manifold[] {
  const edges = graph.edges.filter((edge) => edge.target === nodeId);
  edges.sort((a, b) => {
    const handle = (a.targetHandle ?? '').localeCompare(b.targetHandle ?? '');
    if (handle !== 0) return handle;
    return a.id.localeCompare(b.id);
  });
  const inputs: Manifold[] = [];
  for (const edge of edges) {
    const solid = solids.get(edge.source);
    if (solid && !solid.isEmpty()) inputs.push(session.clone(solid));
  }
  return inputs;
}

function applyBoolean(operation: BooleanOp, inputs: Manifold[], session: Session): Manifold | null {
  if (inputs.length === 0) return null;
  if (inputs.length === 1) return inputs[0] ?? null;
  const { Manifold } = session;
  if (operation === 'union') return session.track(Manifold.union(inputs));
  if (operation === 'difference') return session.track(Manifold.difference(inputs));
  return session.track(Manifold.intersection(inputs));
}

function axisSize(solid: Manifold, axis: Axis): { min: number; max: number; size: number } {
  const box = solid.boundingBox();
  const min = box.min[axis];
  const max = box.max[axis];
  return { min, max, size: max - min };
}

function orientedCylinder(
  length: number,
  radius: number,
  axis: Axis,
  center: [number, number, number],
  session: Session,
): Manifold {
  let solid = session.track(session.Manifold.cylinder(length, radius, radius, undefined, true));
  if (axis === 0) solid = session.track(solid.rotate([0, 90, 0]));
  else if (axis === 1) solid = session.track(solid.rotate([90, 0, 0]));
  return session.track(solid.translate(center));
}

function splitToFit(
  solid: Manifold,
  limits: [number, number, number],
  pin: PinSpec,
  slack: [number, number, number],
  depth: number,
  stats: SplitStats,
  session: Session,
): Manifold[] {
  if (depth > 12 || solid.isEmpty()) return [solid];

  let axis: Axis | null = null;
  let worst = 1;
  for (const candidate of [0, 1, 2] as const) {
    const ratio = axisSize(solid, candidate).size / (limits[candidate] + slack[candidate]);
    if (ratio > worst) {
      worst = ratio;
      axis = candidate;
    }
  }
  if (axis === null) return [solid];

  const { min, max, size } = axisSize(solid, axis);
  const offset = min + limits[axis];
  if (offset >= max - 0.05) return [solid];

  const normal: [number, number, number] = [0, 0, 0];
  normal[axis] = 1;
  const [positive, negative] = solid.splitByPlane(normal, offset);
  session.track(positive);
  session.track(negative);
  if (positive.isEmpty() || negative.isEmpty()) return [solid];
  if (axisSize(negative, axis).size >= size - 0.01 && axisSize(positive, axis).size >= size - 0.01) {
    return [solid];
  }

  const box = solid.boundingBox();
  const center: [number, number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  center[axis] = offset;

  const cross = ([0, 1, 2] as const)
    .filter((candidate) => candidate !== axis)
    .map((candidate) => axisSize(solid, candidate).size);
  const face = Math.min(...cross);
  let negativePiece = negative;
  let positivePiece = positive;
  if (face > pin.diameter) {
    const pinTool = orientedCylinder(pin.length, pin.diameter / 2, axis, center, session);
    const holeTool = orientedCylinder(pin.length + 0.8, pin.diameter / 2 + pin.clearance, axis, center, session);
    negativePiece = session.track(negative.add(pinTool));
    positivePiece = session.track(positive.subtract(holeTool));
    stats.pins += 1;
  } else {
    stats.skippedPins += 1;
  }

  const childSlack: [number, number, number] = [slack[0], slack[1], slack[2]];
  childSlack[axis] = Math.max(childSlack[axis], pin.length);
  return [
    ...splitToFit(negativePiece, limits, pin, childSlack, depth + 1, stats, session),
    ...splitToFit(positivePiece, limits, pin, childSlack, depth + 1, stats, session),
  ];
}

function applyConstraint(
  solid: Manifold,
  node: Extract<GraphNode, { type: 'DimensionalConstraint' }>,
  session: Session,
  notices: GeometryNotice[],
): Manifold {
  const copy = session.clone(solid);
  const box = copy.boundingBox();
  const size = {
    x: box.max[0] - box.min[0],
    y: box.max[1] - box.min[1],
    z: box.max[2] - box.min[2],
  };
  let current = 0;
  switch (node.axis) {
    case 'x':
    case 'width':
      current = size.x;
      break;
    case 'y':
    case 'depth':
      current = size.y;
      break;
    case 'z':
    case 'height':
      current = size.z;
      break;
    case 'radius':
      current = Math.max(size.x, size.y) / 2;
      break;
    case 'diameter':
      current = Math.max(size.x, size.y);
      break;
  }

  if (current < 1e-6) {
    notices.push({
      code: 'constraint-unchanged',
      nodeId: node.id,
      message: `${nodeLabel(node)} has no measurable size on ${node.axis}.`,
    });
    return copy;
  }

  const target = node.valueMm;
  const needsScale =
    node.relation === 'eq'
      ? Math.abs(current - target) > 1e-3
      : node.relation === 'min'
        ? current < target - 1e-3
        : current > target + 1e-3;
  if (!needsScale) {
    notices.push({
      code: 'constraint-unchanged',
      nodeId: node.id,
      message: `${nodeLabel(node)} already satisfies ${node.relation} ${target} mm on ${node.axis}.`,
    });
    return copy;
  }

  const factor = target / current;
  const scale: [number, number, number] =
    node.axis === 'x' || node.axis === 'width'
      ? [factor, 1, 1]
      : node.axis === 'y' || node.axis === 'depth'
        ? [1, factor, 1]
        : node.axis === 'z' || node.axis === 'height'
          ? [1, 1, factor]
          : [factor, factor, 1];
  const center: [number, number, number] = [
    (box.min[0] + box.max[0]) / 2,
    (box.min[1] + box.max[1]) / 2,
    (box.min[2] + box.max[2]) / 2,
  ];
  const moved = session.track(copy.translate([-center[0], -center[1], -center[2]]));
  const scaled = session.track(moved.scale(scale));
  notices.push({
    code: 'constraint-scaled',
    nodeId: node.id,
    message: `Scaled ${node.axis} from ${current.toFixed(2)} mm to ${target} mm (${node.relation}).`,
  });
  return session.track(scaled.translate(center));
}

function toCompiled(solid: Manifold): CompiledMesh | null {
  if (solid.isEmpty() || solid.numTri() === 0) return null;
  const raw = solid.getMesh();
  const stride = raw.numProp;
  const vertCount = raw.vertProperties.length / stride;
  const positions = new Float32Array(vertCount * 3);
  for (let index = 0; index < vertCount; index += 1) {
    const offset = index * stride;
    positions[index * 3] = raw.vertProperties[offset] ?? 0;
    positions[index * 3 + 1] = raw.vertProperties[offset + 1] ?? 0;
    positions[index * 3 + 2] = raw.vertProperties[offset + 2] ?? 0;
  }
  const indices = new Uint32Array(raw.triVerts);
  const box = solid.boundingBox();
  return {
    positions,
    indices,
    triangleCount: indices.length / 3,
    volumeMm3: solid.volume(),
    bounds: {
      min: { x: box.min[0], y: box.min[1], z: box.min[2] },
      max: { x: box.max[0], y: box.max[1], z: box.max[2] },
    },
  };
}

function compileLoaded(wasm: ManifoldToplevel, graph: NodeGraph): CompileResult {
  const session = new Session(wasm);
  const notices: GeometryNotice[] = [];
  try {
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    const order = evaluationOrder(graph);
    const solids = new Map<string, Manifold | null>();

    for (const id of order) {
      const node = nodes.get(id);
      if (!node) continue;
      let solid: Manifold | null = null;

      if (node.type === 'BasePrimitive') {
        solid = buildPrimitive(node, session);
      } else if (node.type === 'Boolean') {
        const inputs = inputSolids(graph, node.id, solids, session);
        solid = applyBoolean(node.operation, inputs, session);
        if (!solid) {
          notices.push({
            code: 'empty-input',
            nodeId: node.id,
            message: `${nodeLabel(node)} has no solid inputs.`,
          });
        }
      } else if (node.type === 'Extrude') {
        solid = extrudeNode(node, graph, nodes, solids, session, notices);
      } else if (node.type === 'Fillet') {
        const inputs = inputSolids(graph, node.id, solids, session);
        solid = inputs[0] ?? null;
        if (!solid) {
          notices.push({
            code: 'empty-input',
            nodeId: node.id,
            message: `${nodeLabel(node)} has no solid input.`,
          });
        } else {
          notices.push({
            code: 'fillet-passthrough',
            nodeId: node.id,
            message: `${nodeLabel(node)} keeps a sharp mesh. manifold-3d has no edge-fillet operator (${node.radiusMm} mm requested).`,
          });
        }
      } else if (node.type === 'AutoSplitWithPins') {
        const inputs = inputSolids(graph, node.id, solids, session);
        const source = inputs[0];
        if (!source) {
          notices.push({
            code: 'empty-input',
            nodeId: node.id,
            message: `${nodeLabel(node)} has no solid input.`,
          });
        } else {
          const stats: SplitStats = { pins: 0, skippedPins: 0 };
          const parts = splitToFit(
            source,
            [node.maxSizeMm.x, node.maxSizeMm.y, node.maxSizeMm.z],
            {
              diameter: node.pinDiameterMm,
              length: node.pinLengthMm,
              clearance: node.pinClearanceMm,
            },
            [0, 0, 0],
            0,
            stats,
            session,
          ).filter((part) => !part.isEmpty());
          if (parts.length > 1) {
            notices.push({
              code: 'auto-split',
              nodeId: node.id,
              message: `Split into ${parts.length} pieces${stats.pins > 0 ? ` with ${stats.pins} alignment pins` : ''}.`,
            });
          }
          if (stats.skippedPins > 0) {
            notices.push({
              code: 'pin-skipped',
              nodeId: node.id,
              message: `Skipped ${stats.skippedPins} pins that were wider than the cut face.`,
            });
          }
          const first = parts[0];
          solid = parts.length <= 1 ? (first ?? null) : session.track(session.Manifold.union(parts));
        }
      } else if (node.type === 'DimensionalConstraint') {
        const target = solids.get(node.targetNodeId);
        if (!target || target.isEmpty()) {
          notices.push({
            code: 'empty-input',
            nodeId: node.id,
            message: `${nodeLabel(node)} has no solid target.`,
          });
        } else {
          solid = applyConstraint(target, node, session, notices);
        }
      }

      solids.set(id, solid);
    }

    const consumed = consumedIds(graph);
    const pieces: Manifold[] = [];
    for (const node of graph.nodes) {
      if (consumed.has(node.id)) continue;
      const solid = solids.get(node.id);
      if (solid && !solid.isEmpty()) pieces.push(solid);
    }

    let result: Manifold | null = null;
    const first = pieces[0];
    if (pieces.length === 1 && first) result = first;
    else if (pieces.length > 1) result = session.track(session.Manifold.union(pieces));

    if (!result) {
      notices.push({ code: 'empty-input', message: 'Graph did not produce a solid.' });
    }
    return { mesh: result ? toCompiled(result) : null, notices };
  } finally {
    session.dispose();
  }
}

function extrudeNode(
  node: Extract<GraphNode, { type: 'Extrude' }>,
  graph: NodeGraph,
  nodes: Map<string, GraphNode>,
  solids: Map<string, Manifold | null>,
  session: Session,
  notices: GeometryNotice[],
): Manifold | null {
  const twist = node.twistDeg ?? 0;
  const divisions = twist === 0 ? undefined : Math.max(1, Math.ceil(Math.abs(twist) / 12));
  const inputs = inputSolids(graph, node.id, solids, session);
  const source = inputs[0];
  if (source) {
    const section = session.trackSection(source.project());
    return session.track(section.extrude(node.heightMm, divisions, twist, [1, 1], false));
  }

  if (node.profileNodeId !== undefined) {
    const profile = nodes.get(node.profileNodeId);
    if (profile?.type === 'BasePrimitive') {
      const section = sectionFromPrimitive(profile.primitive, session);
      const extruded = session.track(section.extrude(node.heightMm, divisions, twist, [1, 1], true));
      return session.track(
        extruded.translate([profile.positionMm.x, profile.positionMm.y, profile.positionMm.z]),
      );
    }
    const solid = solids.get(node.profileNodeId);
    if (solid && !solid.isEmpty()) {
      const section = session.trackSection(session.clone(solid).project());
      return session.track(section.extrude(node.heightMm, divisions, twist, [1, 1], false));
    }
  }

  notices.push({
    code: 'empty-input',
    nodeId: node.id,
    message: `${nodeLabel(node)} has no profile.`,
  });
  return null;
}

/**
 * Compile a NodeGraph to one watertight triangle mesh.
 * Boolean inputs are ordered by `targetHandle` (`a` is the base of a difference).
 * Edge fillets pass the solid through: manifold-3d has no edge-fillet operator.
 * The bed origin is the XY center and Z = 0 is the plate.
 */
export function compileNodeGraph(input: unknown): Promise<CompileResult> {
  try {
    const graph = nodeGraphSchema.parse(input);
    evaluationOrder(graph);
    return withManifold((wasm) => compileLoaded(wasm, graph));
  } catch (error) {
    return Promise.reject(error);
  }
}
