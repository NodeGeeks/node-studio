import type { BuildVolumeMm, NodeGraph } from '@nodestudio/shared';
import type { CompiledMesh, MeshBounds } from '../geometry/mesh';
import { createSampleGraph } from '../sample-graph';

export interface PlateOffset {
  x: number;
  y: number;
}

/** One solid on the bed. The graph stays in model space; offset, rotation, and scale place it. */
export interface PlateModel {
  id: string;
  name: string;
  graph: NodeGraph;
  offsetMm: PlateOffset;
  /** Degrees about Z through the model's own center. Omitted means 0. */
  rotationZDeg?: number;
  /** Uniform scale about the model's base center. Omitted means 1. */
  uniformScale?: number;
  /** Present when the model was imported from an STL instead of a node graph. */
  stlBase64?: string;
}

export const MIN_PLATE_SCALE = 0.05;
export const MAX_PLATE_SCALE = 20;

export function modelRotation(model: Pick<PlateModel, 'rotationZDeg'>): number {
  const rotation = model.rotationZDeg;
  return rotation !== undefined && Number.isFinite(rotation) ? rotation : 0;
}

export function modelScale(model: Pick<PlateModel, 'uniformScale'>): number {
  const scale = model.uniformScale;
  return scale !== undefined && Number.isFinite(scale) && scale > 0 ? scale : 1;
}

export function normalizeDegrees(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const turns = ((value % 360) + 360) % 360;
  return Math.round(turns * 1000) / 1000;
}

export interface PlateState {
  models: PlateModel[];
  selectedId: string | null;
}

const emptyGraph: NodeGraph = { version: 1, units: 'mm', nodes: [], edges: [] };

export function createInitialPlate(): PlateState {
  return {
    models: [
      {
        id: 'sample-plate',
        name: 'Sample plate',
        graph: createSampleGraph(),
        offsetMm: { x: 0, y: 0 },
      },
    ],
    selectedId: 'sample-plate',
  };
}

export function emptyCanvasGraph(): NodeGraph {
  return emptyGraph;
}

export function nextModelId(plate: PlateState, base: string): string {
  const ids = new Set(plate.models.map((model) => model.id));
  if (!ids.has(base)) return base;
  let suffix = 2;
  while (ids.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

export function selectModel(plate: PlateState, id: string | null): PlateState {
  if (id === plate.selectedId) return plate;
  if (id !== null && !plate.models.some((model) => model.id === id)) return plate;
  return { ...plate, selectedId: id };
}

export function deleteModel(plate: PlateState, id: string): PlateState {
  const models = plate.models.filter((model) => model.id !== id);
  if (models.length === plate.models.length) return plate;
  return {
    models,
    selectedId: plate.selectedId === id ? null : plate.selectedId,
  };
}

/**
 * Keep the model's XY footprint inside the bed.
 * A solid larger than the bed is centered so it cannot be dragged further out.
 * Z is not moved; the plate is the XY plane for both FDM and MSLA.
 */
export function clampOffset(bounds: MeshBounds, offset: PlateOffset, volume: Pick<BuildVolumeMm, 'x' | 'y'>): PlateOffset {
  return {
    x: clampAxis(bounds.min.x, bounds.max.x, offset.x, volume.x),
    y: clampAxis(bounds.min.y, bounds.max.y, offset.y, volume.y),
  };
}

function clampAxis(min: number, max: number, offset: number, bed: number): number {
  const size = max - min;
  if (!(size >= 0) || !(bed > 0) || !Number.isFinite(offset)) return 0;
  const center = (min + max) / 2;
  if (size >= bed - 1e-6) return -center;
  const half = bed / 2;
  const low = -half - min;
  const high = half - max;
  if (offset < low) return low;
  if (offset > high) return high;
  return offset;
}

export function moveModel(
  plate: PlateState,
  id: string,
  offset: PlateOffset,
  bounds: MeshBounds,
  volume: Pick<BuildVolumeMm, 'x' | 'y'>,
): PlateState {
  const current = plate.models.find((model) => model.id === id);
  if (!current) return plate;
  const next = clampOffset(bounds, offset, volume);
  if (next.x === current.offsetMm.x && next.y === current.offsetMm.y) return plate;
  return {
    ...plate,
    models: plate.models.map((model) => (model.id === id ? { ...model, offsetMm: next } : model)),
  };
}

export function addPlateModel(
  plate: PlateState,
  model: PlateModel,
  bounds: MeshBounds,
  volume: Pick<BuildVolumeMm, 'x' | 'y'>,
): PlateState {
  const index = plate.models.length;
  const spanX = Math.max(bounds.max.x - bounds.min.x, 8);
  const spanY = Math.max(bounds.max.y - bounds.min.y, 8);
  const cellX = spanX + 6;
  const cellY = spanY + 6;
  const columns = Math.max(1, Math.floor(volume.x / cellX));
  const column = index % columns;
  const row = Math.floor(index / columns);
  const proposed = {
    x: -volume.x / 2 + cellX / 2 + column * cellX,
    y: volume.y / 2 - cellY / 2 - row * cellY,
  };
  const offsetMm = clampOffset(bounds, proposed, volume);
  return {
    models: [...plate.models, { ...model, offsetMm }],
    selectedId: model.id,
  };
}

/**
 * Bounds after a uniform scale about the base center and a Z rotation.
 * Scale 1 and rotation 0 return the same bounds object.
 */
export function orientedBounds(bounds: MeshBounds, rotationZDeg: number, uniformScale: number): MeshBounds {
  const scale = Number.isFinite(uniformScale) && uniformScale > 0 ? uniformScale : 1;
  const rotation = normalizeDegrees(rotationZDeg);
  if (rotation === 0 && scale === 1) return bounds;
  const cx = (bounds.min.x + bounds.max.x) / 2;
  const cy = (bounds.min.y + bounds.max.y) / 2;
  const z0 = bounds.min.z;
  const height = Math.max(0, bounds.max.z - bounds.min.z) * scale;
  if (rotation === 0) {
    const hx = ((bounds.max.x - bounds.min.x) / 2) * scale;
    const hy = ((bounds.max.y - bounds.min.y) / 2) * scale;
    return {
      min: { x: cx - hx, y: cy - hy, z: z0 },
      max: { x: cx + hx, y: cy + hy, z: z0 + height },
    };
  }
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const corners: Array<[number, number]> = [
    [bounds.min.x, bounds.min.y],
    [bounds.max.x, bounds.min.y],
    [bounds.max.x, bounds.max.y],
    [bounds.min.x, bounds.max.y],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of corners) {
    const dx = (x - cx) * scale;
    const dy = (y - cy) * scale;
    const rx = cx + dx * cos - dy * sin;
    const ry = cy + dx * sin + dy * cos;
    minX = Math.min(minX, rx);
    minY = Math.min(minY, ry);
    maxX = Math.max(maxX, rx);
    maxY = Math.max(maxY, ry);
  }
  return {
    min: { x: minX, y: minY, z: z0 },
    max: { x: maxX, y: maxY, z: z0 + height },
  };
}

/** Largest uniform scale at or below `requested` whose oriented bounds fit the build volume. */
export function fitUniformScale(
  bounds: MeshBounds,
  rotationZDeg: number,
  requested: number,
  volume: BuildVolumeMm,
): number {
  const asked = Number.isFinite(requested) ? requested : 1;
  const unit = orientedBounds(bounds, rotationZDeg, 1);
  const sizeX = unit.max.x - unit.min.x;
  const sizeY = unit.max.y - unit.min.y;
  const height = Math.max(0, bounds.max.z - bounds.min.z);
  let limit = MAX_PLATE_SCALE;
  if (sizeX > 1e-6 && volume.x > 0) limit = Math.min(limit, volume.x / sizeX);
  if (sizeY > 1e-6 && volume.y > 0) limit = Math.min(limit, volume.y / sizeY);
  if (height > 1e-6 && volume.z > 0) {
    const headroom = volume.z - bounds.min.z;
    if (headroom > 1e-6) limit = Math.min(limit, headroom / height);
    else limit = MIN_PLATE_SCALE;
  }
  const fitted = Math.min(Math.max(asked, MIN_PLATE_SCALE), limit, MAX_PLATE_SCALE);
  const rounded = Math.floor(fitted * 1000 + 1e-6) / 1000;
  return Math.min(MAX_PLATE_SCALE, Math.max(MIN_PLATE_SCALE, rounded));
}

function cloneGraph(graph: NodeGraph): NodeGraph {
  return structuredClone(graph);
}

/** Copy the selected model, shift it in X, and keep the copy inside the bed. */
export function duplicateModel(
  plate: PlateState,
  id: string,
  bounds: MeshBounds,
  volume: Pick<BuildVolumeMm, 'x' | 'y'>,
): PlateState {
  const source = plate.models.find((model) => model.id === id);
  if (!source) return plate;
  const rotationZDeg = normalizeDegrees(modelRotation(source));
  const uniformScale = modelScale(source);
  const oriented = orientedBounds(bounds, rotationZDeg, uniformScale);
  const span = Math.max(oriented.max.x - oriented.min.x, 8);
  const offsetMm = clampOffset(oriented, { x: source.offsetMm.x + span + 4, y: source.offsetMm.y }, volume);
  const copy: PlateModel = {
    ...source,
    id: nextModelId(plate, `${source.id}-copy`),
    name: `Copy of ${source.name}`.slice(0, 120),
    graph: cloneGraph(source.graph),
    offsetMm,
    rotationZDeg,
    uniformScale,
  };
  return { models: [...plate.models, copy], selectedId: copy.id };
}

/** Turn the selected model 90° about Z and shrink the scale if the new footprint would leave the volume. */
export function rotateModelZ(
  plate: PlateState,
  id: string,
  bounds: MeshBounds,
  volume: BuildVolumeMm,
  deltaDeg = 90,
): PlateState {
  const source = plate.models.find((model) => model.id === id);
  if (!source) return plate;
  const rotationZDeg = normalizeDegrees(modelRotation(source) + deltaDeg);
  const uniformScale = fitUniformScale(bounds, rotationZDeg, modelScale(source), volume);
  const offsetMm = clampOffset(orientedBounds(bounds, rotationZDeg, uniformScale), source.offsetMm, volume);
  return {
    ...plate,
    models: plate.models.map((model) => (model.id === id ? { ...model, rotationZDeg, uniformScale, offsetMm } : model)),
  };
}

/** Set a uniform scale and keep the oriented model inside the build volume. */
export function scaleModel(
  plate: PlateState,
  id: string,
  requested: number,
  bounds: MeshBounds,
  volume: BuildVolumeMm,
): PlateState {
  const source = plate.models.find((model) => model.id === id);
  if (!source) return plate;
  const rotationZDeg = normalizeDegrees(modelRotation(source));
  const uniformScale = fitUniformScale(bounds, rotationZDeg, requested, volume);
  const offsetMm = clampOffset(orientedBounds(bounds, rotationZDeg, uniformScale), source.offsetMm, volume);
  if (
    uniformScale === modelScale(source) &&
    offsetMm.x === source.offsetMm.x &&
    offsetMm.y === source.offsetMm.y &&
    source.uniformScale === uniformScale &&
    normalizeDegrees(modelRotation(source)) === rotationZDeg
  ) {
    return plate;
  }
  return {
    ...plate,
    models: plate.models.map((model) => (model.id === id ? { ...model, rotationZDeg, uniformScale, offsetMm } : model)),
  };
}

export function updateModelGraph(plate: PlateState, id: string, graph: NodeGraph): PlateState {
  if (!plate.models.some((model) => model.id === id)) return plate;
  return {
    ...plate,
    models: plate.models.map((model) => (model.id === id ? { ...model, graph } : model)),
  };
}

/** Meshy replaces the selected model. With nothing selected it adds a model instead of clearing the plate. */
export function setGeneratedGraph(plate: PlateState, graph: NodeGraph): PlateState {
  if (plate.selectedId && plate.models.some((model) => model.id === plate.selectedId)) {
    return {
      ...plate,
      models: plate.models.map((model) =>
        model.id === plate.selectedId
          ? { id: model.id, name: 'Generated part', graph, offsetMm: model.offsetMm }
          : model,
      ),
    };
  }
  const id = nextModelId(plate, 'generated');
  return {
    models: [...plate.models, { id, name: 'Generated part', graph, offsetMm: { x: 0, y: 0 } }],
    selectedId: id,
  };
}

export function clampPlate(
  plate: PlateState,
  boundsById: Record<string, MeshBounds | undefined>,
  volume: BuildVolumeMm,
): PlateState {
  let changed = false;
  const models = plate.models.map((model) => {
    const bounds = boundsById[model.id];
    if (!bounds) return model;
    const rotationZDeg = normalizeDegrees(modelRotation(model));
    const identity = rotationZDeg === 0 && modelScale(model) === 1;
    const uniformScale = identity ? 1 : fitUniformScale(bounds, rotationZDeg, modelScale(model), volume);
    const oriented = orientedBounds(bounds, rotationZDeg, uniformScale);
    const offsetMm = clampOffset(oriented, model.offsetMm, volume);
    const scaleSame = identity ? model.uniformScale === undefined || model.uniformScale === 1 : model.uniformScale === uniformScale;
    if (scaleSame && offsetMm.x === model.offsetMm.x && offsetMm.y === model.offsetMm.y) return model;
    changed = true;
    return { ...model, uniformScale, offsetMm };
  });
  return changed ? { ...plate, models } : plate;
}

export function offsetBounds(bounds: MeshBounds, offset: PlateOffset): MeshBounds {
  return {
    min: { x: bounds.min.x + offset.x, y: bounds.min.y + offset.y, z: bounds.min.z },
    max: { x: bounds.max.x + offset.x, y: bounds.max.y + offset.y, z: bounds.max.z },
  };
}

/** Scale about the base center, then rotate about Z. Scale 1 and rotation 0 return the same mesh. */
export function transformMesh(mesh: CompiledMesh, rotationZDeg: number, uniformScale: number): CompiledMesh {
  const scale = Number.isFinite(uniformScale) && uniformScale > 0 ? uniformScale : 1;
  const rotation = normalizeDegrees(rotationZDeg);
  if (rotation === 0 && scale === 1) return mesh;
  const cx = (mesh.bounds.min.x + mesh.bounds.max.x) / 2;
  const cy = (mesh.bounds.min.y + mesh.bounds.max.y) / 2;
  const z0 = mesh.bounds.min.z;
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const positions = new Float32Array(mesh.positions.length);
  for (let index = 0; index < mesh.positions.length; index += 3) {
    const x = mesh.positions[index] ?? 0;
    const y = mesh.positions[index + 1] ?? 0;
    const z = mesh.positions[index + 2] ?? 0;
    const dx = (x - cx) * scale;
    const dy = (y - cy) * scale;
    const dz = (z - z0) * scale;
    positions[index] = cx + dx * cos - dy * sin;
    positions[index + 1] = cy + dx * sin + dy * cos;
    positions[index + 2] = z0 + dz;
  }
  const volumeFactor = scale * scale * scale;
  return {
    positions,
    indices: mesh.indices,
    triangleCount: mesh.triangleCount,
    volumeMm3: mesh.volumeMm3 * volumeFactor,
    bounds: orientedBounds(mesh.bounds, rotation, scale),
  };
}

export function placeOnPlate(mesh: CompiledMesh, model: PlateModel): CompiledMesh {
  return placedMesh(transformMesh(mesh, modelRotation(model), modelScale(model)), model.offsetMm);
}

export function placedMesh(mesh: CompiledMesh, offset: PlateOffset): CompiledMesh {
  if (offset.x === 0 && offset.y === 0) return mesh;
  const positions = new Float32Array(mesh.positions);
  for (let index = 0; index < positions.length; index += 3) {
    positions[index] = (positions[index] ?? 0) + offset.x;
    positions[index + 1] = (positions[index + 1] ?? 0) + offset.y;
  }
  return {
    positions,
    indices: mesh.indices,
    triangleCount: mesh.triangleCount,
    volumeMm3: mesh.volumeMm3,
    bounds: offsetBounds(mesh.bounds, offset),
  };
}

export function mergeMeshes(meshes: CompiledMesh[]): CompiledMesh | null {
  const first = meshes[0];
  if (!first) return null;
  if (meshes.length === 1) return first;
  let positionCount = 0;
  let indexCount = 0;
  let volumeMm3 = 0;
  for (const mesh of meshes) {
    positionCount += mesh.positions.length;
    indexCount += mesh.indices.length;
    volumeMm3 += mesh.volumeMm3;
  }
  const positions = new Float32Array(positionCount);
  const indices = new Uint32Array(indexCount);
  const bounds: MeshBounds = {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
  };
  let positionCursor = 0;
  let indexCursor = 0;
  let vertexBase = 0;
  for (const mesh of meshes) {
    positions.set(mesh.positions, positionCursor);
    for (let index = 0; index < mesh.indices.length; index += 1) {
      indices[indexCursor + index] = (mesh.indices[index] ?? 0) + vertexBase;
    }
    positionCursor += mesh.positions.length;
    indexCursor += mesh.indices.length;
    vertexBase += mesh.positions.length / 3;
    bounds.min.x = Math.min(bounds.min.x, mesh.bounds.min.x);
    bounds.min.y = Math.min(bounds.min.y, mesh.bounds.min.y);
    bounds.min.z = Math.min(bounds.min.z, mesh.bounds.min.z);
    bounds.max.x = Math.max(bounds.max.x, mesh.bounds.max.x);
    bounds.max.y = Math.max(bounds.max.y, mesh.bounds.max.y);
    bounds.max.z = Math.max(bounds.max.z, mesh.bounds.max.z);
  }
  return {
    positions,
    indices,
    triangleCount: indexCount / 3,
    volumeMm3,
    bounds,
  };
}

export function plateFromSaved(
  graph: NodeGraph,
  models: PlateModel[] | undefined,
): PlateState {
  if (models && models.length > 0) {
    const first = models[0];
    return { models, selectedId: first ? first.id : null };
  }
  if (models && models.length === 0) return { models: [], selectedId: null };
  return {
    models: [{ id: 'opened-part', name: 'Opened part', graph, offsetMm: { x: 0, y: 0 } }],
    selectedId: 'opened-part',
  };
}
