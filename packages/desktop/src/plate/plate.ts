import type { BuildVolumeMm, NodeGraph } from '@nodestudio/shared';
import type { CompiledMesh, MeshBounds } from '../geometry/mesh';
import { createSampleGraph } from '../sample-graph';

export interface PlateOffset {
  x: number;
  y: number;
}

/** One solid on the bed. The graph stays in model space; the offset slides it in XY. */
export interface PlateModel {
  id: string;
  name: string;
  graph: NodeGraph;
  offsetMm: PlateOffset;
  /** Present when the model was imported from an STL instead of a node graph. */
  stlBase64?: string;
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
  volume: Pick<BuildVolumeMm, 'x' | 'y'>,
): PlateState {
  let changed = false;
  const models = plate.models.map((model) => {
    const bounds = boundsById[model.id];
    if (!bounds) return model;
    const offsetMm = clampOffset(bounds, model.offsetMm, volume);
    if (offsetMm.x === model.offsetMm.x && offsetMm.y === model.offsetMm.y) return model;
    changed = true;
    return { ...model, offsetMm };
  });
  return changed ? { ...plate, models } : plate;
}

export function offsetBounds(bounds: MeshBounds, offset: PlateOffset): MeshBounds {
  return {
    min: { x: bounds.min.x + offset.x, y: bounds.min.y + offset.y, z: bounds.min.z },
    max: { x: bounds.max.x + offset.x, y: bounds.max.y + offset.y, z: bounds.max.z },
  };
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
