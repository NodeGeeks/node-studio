import type { PrinterProfile } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import { infillLoops, infillNote } from './infill.js';
import { sliceLayerHeightMm, type SliceLayer, type SlicePlan, type SlicePoint } from './slice-plan.js';

export const filamentSupportStyles = ['grid', 'snug', 'tree'] as const;
export type FilamentSupportStyle = (typeof filamentSupportStyles)[number];

/**
 * Filament support settings. Thickness is a nozzle-width bead.
 * Overhang is degrees from vertical, matching the overhang heatmap.
 * These are FDM rules. Resin tip penetration is not used here.
 */
export interface FilamentSupportSettings {
  enabled: boolean;
  style: FilamentSupportStyle;
  spacingMm: number;
  overhangDeg: number;
  thicknessMm: number;
}

export function isFilamentSupportStyle(value: unknown): value is FilamentSupportStyle {
  return value === 'grid' || value === 'snug' || value === 'tree';
}

export function defaultFilamentSupports(nozzleDiameterMm: number): FilamentSupportSettings {
  return clampFilamentSupports(
    {
      enabled: false,
      style: 'grid',
      spacingMm: 2.5,
      overhangDeg: 45,
      thicknessMm: nozzleDiameterMm,
    },
    nozzleDiameterMm,
  );
}

export function clampFilamentSupports(
  settings: FilamentSupportSettings,
  nozzleDiameterMm: number,
): FilamentSupportSettings {
  const nozzle = nozzleDiameterMm;
  const thickness = Number.isFinite(settings.thicknessMm) ? settings.thicknessMm : nozzle;
  const spacing = Number.isFinite(settings.spacingMm) ? settings.spacingMm : 2.5;
  const overhang = Number.isFinite(settings.overhangDeg) ? settings.overhangDeg : 45;
  return {
    enabled: Boolean(settings.enabled),
    style: isFilamentSupportStyle(settings.style) ? settings.style : 'grid',
    spacingMm: roundMm(clamp(spacing, Math.max(nozzle, 0.4), 20)),
    overhangDeg: Math.round(clamp(overhang, 0, 90)),
    thicknessMm: roundMm(clamp(thickness, nozzle, Math.max(nozzle * 3, nozzle))),
  };
}

export function parseFilamentSupports(raw: unknown, nozzleDiameterMm: number): FilamentSupportSettings {
  const fallback = defaultFilamentSupports(nozzleDiameterMm);
  if (typeof raw !== 'object' || raw === null) return fallback;
  const record = raw as Record<string, unknown>;
  return clampFilamentSupports(
    {
      enabled: record['enabled'] === true,
      style: isFilamentSupportStyle(record['style']) ? record['style'] : fallback.style,
      spacingMm: typeof record['spacingMm'] === 'number' ? record['spacingMm'] : fallback.spacingMm,
      overhangDeg: typeof record['overhangDeg'] === 'number' ? record['overhangDeg'] : fallback.overhangDeg,
      thicknessMm: typeof record['thicknessMm'] === 'number' ? record['thicknessMm'] : fallback.thicknessMm,
    },
    nozzleDiameterMm,
  );
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface Occupancy {
  width: number;
  height: number;
  pixelMm: number;
  originX: number;
  originY: number;
  filled: Uint8Array;
}

interface Triangle {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  cx: number;
  cy: number;
  cz: number;
  minZ: number;
  maxZ: number;
}

function meshTriangles(mesh: CompiledMesh): Triangle[] {
  const triangles: Triangle[] = [];
  const { positions, indices } = mesh;
  for (let offset = 0; offset < indices.length; offset += 3) {
    const ia = indices[offset] ?? 0;
    const ib = indices[offset + 1] ?? 0;
    const ic = indices[offset + 2] ?? 0;
    const az = positions[ia * 3 + 2] ?? 0;
    const bz = positions[ib * 3 + 2] ?? 0;
    const cz = positions[ic * 3 + 2] ?? 0;
    triangles.push({
      ax: positions[ia * 3] ?? 0,
      ay: positions[ia * 3 + 1] ?? 0,
      az,
      bx: positions[ib * 3] ?? 0,
      by: positions[ib * 3 + 1] ?? 0,
      bz,
      cx: positions[ic * 3] ?? 0,
      cy: positions[ic * 3 + 1] ?? 0,
      cz,
      minZ: Math.min(az, bz, cz),
      maxZ: Math.max(az, bz, cz),
    });
  }
  return triangles;
}

function occupancySize(mesh: CompiledMesh, pixelMm: number): Omit<Occupancy, 'filled'> {
  const pad = pixelMm * 2;
  const originX = mesh.bounds.min.x - pad;
  const originY = mesh.bounds.min.y - pad;
  const width = Math.max(4, Math.ceil((mesh.bounds.max.x - mesh.bounds.min.x + pad * 2) / pixelMm));
  const height = Math.max(4, Math.ceil((mesh.bounds.max.y - mesh.bounds.min.y + pad * 2) / pixelMm));
  return { width, height, pixelMm, originX, originY };
}

function worldOf(grid: Occupancy, x: number, y: number): SlicePoint {
  return {
    x: roundMm(grid.originX + (x + 0.5) * grid.pixelMm),
    y: roundMm(grid.originY + (y + 0.5) * grid.pixelMm),
  };
}

function pixelOf(grid: Occupancy, x: number, y: number): { x: number; y: number } {
  return {
    x: Math.floor((x - grid.originX) / grid.pixelMm),
    y: Math.floor((y - grid.originY) / grid.pixelMm),
  };
}

function fillOccupancy(grid: Occupancy, triangles: Triangle[], zMm: number): void {
  grid.filled.fill(0);
  const segments: Array<[SlicePoint, SlicePoint]> = [];
  for (const triangle of triangles) {
    if (zMm < triangle.minZ - 1e-6 || zMm > triangle.maxZ + 1e-6) continue;
    if (
      Math.abs(triangle.az - zMm) < 1e-4 &&
      Math.abs(triangle.bz - zMm) < 1e-4 &&
      Math.abs(triangle.cz - zMm) < 1e-4
    ) {
      fillTriangle(grid, triangle);
      continue;
    }
    const hits: SlicePoint[] = [];
    const edges: Array<[number, number, number, number, number, number]> = [
      [triangle.ax, triangle.ay, triangle.az, triangle.bx, triangle.by, triangle.bz],
      [triangle.bx, triangle.by, triangle.bz, triangle.cx, triangle.cy, triangle.cz],
      [triangle.cx, triangle.cy, triangle.cz, triangle.ax, triangle.ay, triangle.az],
    ];
    for (const [x0, y0, z0, x1, y1, z1] of edges) {
      const dz = z1 - z0;
      if (Math.abs(dz) < 1e-9) continue;
      const t = (zMm - z0) / dz;
      if (t < -1e-5 || t > 1 + 1e-5) continue;
      const clamped = Math.min(1, Math.max(0, t));
      hits.push({ x: x0 + (x1 - x0) * clamped, y: y0 + (y1 - y0) * clamped });
    }
    const unique: SlicePoint[] = [];
    for (const hit of hits) {
      if (!unique.some((point) => Math.hypot(point.x - hit.x, point.y - hit.y) < 1e-4)) unique.push(hit);
    }
    const first = unique[0];
    const second = unique[1];
    if (first && second) segments.push([first, second]);
  }
  fillSegments(grid, segments);
}

function fillTriangle(grid: Occupancy, triangle: Triangle): void {
  const minX = Math.min(triangle.ax, triangle.bx, triangle.cx);
  const maxX = Math.max(triangle.ax, triangle.bx, triangle.cx);
  const minY = Math.min(triangle.ay, triangle.by, triangle.cy);
  const maxY = Math.max(triangle.ay, triangle.by, triangle.cy);
  const start = pixelOf(grid, minX, minY);
  const end = pixelOf(grid, maxX, maxY);
  for (let y = Math.max(0, start.y); y <= Math.min(grid.height - 1, end.y); y += 1) {
    for (let x = Math.max(0, start.x); x <= Math.min(grid.width - 1, end.x); x += 1) {
      const point = worldOf(grid, x, y);
      if (pointInTriangle(point.x, point.y, triangle)) grid.filled[y * grid.width + x] = 1;
    }
  }
}

function pointInTriangle(x: number, y: number, triangle: Triangle): boolean {
  const d1 = sign(x, y, triangle.ax, triangle.ay, triangle.bx, triangle.by);
  const d2 = sign(x, y, triangle.bx, triangle.by, triangle.cx, triangle.cy);
  const d3 = sign(x, y, triangle.cx, triangle.cy, triangle.ax, triangle.ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function sign(x: number, y: number, x0: number, y0: number, x1: number, y1: number): number {
  return (x - x1) * (y0 - y1) - (x0 - x1) * (y - y1);
}

function fillSegments(grid: Occupancy, segments: Array<[SlicePoint, SlicePoint]>): void {
  for (let y = 0; y < grid.height; y += 1) {
    const worldY = grid.originY + (y + 0.5) * grid.pixelMm;
    const crossings: number[] = [];
    for (const [start, end] of segments) {
      const low = Math.min(start.y, end.y);
      const high = Math.max(start.y, end.y);
      if (worldY < low || worldY >= high) continue;
      const t = (worldY - start.y) / (end.y - start.y);
      crossings.push(start.x + (end.x - start.x) * t);
    }
    crossings.sort((a, b) => a - b);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const left = crossings[pair];
      const right = crossings[pair + 1];
      if (left === undefined || right === undefined || right - left < 1e-4) continue;
      const x0 = Math.max(0, Math.floor((left - grid.originX) / grid.pixelMm));
      const x1 = Math.min(grid.width - 1, Math.floor((right - grid.originX) / grid.pixelMm));
      for (let x = x0; x <= x1; x += 1) grid.filled[y * grid.width + x] = 1;
    }
  }
}

function dilate(source: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(source.length);
  const reach = Math.max(0, Math.ceil(radius));
  if (reach === 0) {
    out.set(source);
    return out;
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!source[y * width + x]) continue;
      for (let dy = -reach; dy <= reach; dy += 1) {
        for (let dx = -reach; dx <= reach; dx += 1) {
          if (dx * dx + dy * dy > reach * reach) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          out[ny * width + nx] = 1;
        }
      }
    }
  }
  return out;
}

function filledAt(grid: Occupancy, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= grid.width || y >= grid.height) return false;
  return grid.filled[y * grid.width + x] === 1;
}

/** Closed outlines of the filled pixels, used as the local model toolpath. */
function contourLoops(grid: Occupancy): SlicePoint[][] {
  const edges = new Map<string, Array<{ x: number; y: number }>>();
  const key = (x: number, y: number) => `${x},${y}`;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const from = key(x0, y0);
    const list = edges.get(from) ?? [];
    list.push({ x: x1, y: y1 });
    edges.set(from, list);
  };
  for (let y = 0; y < grid.height; y += 1) {
    for (let x = 0; x < grid.width; x += 1) {
      if (!filledAt(grid, x, y)) continue;
      if (!filledAt(grid, x, y - 1)) add(x, y, x + 1, y);
      if (!filledAt(grid, x + 1, y)) add(x + 1, y, x + 1, y + 1);
      if (!filledAt(grid, x, y + 1)) add(x + 1, y + 1, x, y + 1);
      if (!filledAt(grid, x - 1, y)) add(x, y + 1, x, y);
    }
  }
  const loops: SlicePoint[][] = [];
  while (edges.size > 0) {
    const startKey = edges.keys().next().value;
    if (!startKey) break;
    const [sx, sy] = startKey.split(',').map(Number);
    if (sx === undefined || sy === undefined) break;
    const loop: SlicePoint[] = [];
    let x = sx;
    let y = sy;
    for (let step = 0; step < grid.width * grid.height * 4; step += 1) {
      loop.push({
        x: roundMm(grid.originX + x * grid.pixelMm),
        y: roundMm(grid.originY + y * grid.pixelMm),
      });
      const nextList = edges.get(key(x, y));
      const next = nextList?.shift();
      if (!nextList || nextList.length === 0) edges.delete(key(x, y));
      if (!next) break;
      x = next.x;
      y = next.y;
      if (x === sx && y === sy) {
        loop.push({
          x: roundMm(grid.originX + x * grid.pixelMm),
          y: roundMm(grid.originY + y * grid.pixelMm),
        });
        break;
      }
    }
    if (loop.length >= 4) loops.push(loop);
  }
  return loops;
}

function hatchMask(grid: Occupancy, mask: Uint8Array, spacingMm: number, bothAxes: boolean): SlicePoint[][] {
  const loops: SlicePoint[][] = [];
  const step = Math.max(1, Math.round(spacingMm / grid.pixelMm));
  for (let y = 0; y < grid.height; y += step) {
    let run: SlicePoint[] = [];
    for (let x = 0; x < grid.width; x += 1) {
      if (mask[y * grid.width + x]) {
        run.push(worldOf(grid, x, y));
      } else if (run.length > 1) {
        loops.push(run);
        run = [];
      } else {
        run = [];
      }
    }
    if (run.length > 1) loops.push(run);
  }
  if (!bothAxes) return loops;
  for (let x = 0; x < grid.width; x += step) {
    let run: SlicePoint[] = [];
    for (let y = 0; y < grid.height; y += 1) {
      if (mask[y * grid.width + x]) {
        run.push(worldOf(grid, x, y));
      } else if (run.length > 1) {
        loops.push(run);
        run = [];
      } else {
        run = [];
      }
    }
    if (run.length > 1) loops.push(run);
  }
  return loops;
}

function thickenLoops(loops: SlicePoint[][], thicknessMm: number, nozzleMm: number): SlicePoint[][] {
  const extra = Math.max(0, Math.round(thicknessMm / Math.max(nozzleMm, 0.05)) - 1);
  if (extra === 0) return loops;
  const out = [...loops];
  for (const loop of loops) {
    for (let pass = 1; pass <= extra; pass += 1) {
      const offset = nozzleMm * pass;
      out.push(loop.map((point) => ({ x: roundMm(point.x + offset), y: point.y })));
    }
  }
  return out;
}

interface Cluster {
  x: number;
  y: number;
  count: number;
}

function clusterMask(grid: Occupancy, mask: Uint8Array, spacingMm: number): Cluster[] {
  const step = Math.max(1, Math.round(spacingMm / grid.pixelMm));
  const clusters: Cluster[] = [];
  for (let y = 0; y < grid.height; y += step) {
    for (let x = 0; x < grid.width; x += step) {
      let count = 0;
      let sx = 0;
      let sy = 0;
      for (let dy = 0; dy < step && y + dy < grid.height; dy += 1) {
        for (let dx = 0; dx < step && x + dx < grid.width; dx += 1) {
          if (!mask[(y + dy) * grid.width + (x + dx)]) continue;
          count += 1;
          sx += x + dx;
          sy += y + dy;
        }
      }
      if (count === 0) continue;
      const point = worldOf(grid, sx / count, sy / count);
      clusters.push({ x: point.x, y: point.y, count });
    }
  }
  return clusters;
}

function treeLoops(clusters: Cluster[], thicknessMm: number, merge: number): SlicePoint[][] {
  const loops: SlicePoint[][] = [];
  const merged: Cluster[] = [];
  for (const cluster of clusters) {
    const host = merged.find((item) => Math.hypot(item.x - cluster.x, item.y - cluster.y) < merge);
    if (host) {
      const total = host.count + cluster.count;
      host.x = (host.x * host.count + cluster.x * cluster.count) / total;
      host.y = (host.y * host.count + cluster.y * cluster.count) / total;
      host.count = total;
    } else {
      merged.push({ ...cluster });
    }
  }
  const radius = Math.max(thicknessMm, 0.2) / 2;
  for (const cluster of merged) {
    loops.push([
      { x: roundMm(cluster.x - radius), y: roundMm(cluster.y - radius) },
      { x: roundMm(cluster.x + radius), y: roundMm(cluster.y - radius) },
      { x: roundMm(cluster.x + radius), y: roundMm(cluster.y + radius) },
      { x: roundMm(cluster.x - radius), y: roundMm(cluster.y + radius) },
      { x: roundMm(cluster.x - radius), y: roundMm(cluster.y - radius) },
    ]);
  }
  return loops;
}

function rectangle(bounds: CompiledMesh['bounds']): SlicePoint[] {
  const { min, max } = bounds;
  if (!(max.x - min.x > 0) || !(max.y - min.y > 0)) return [];
  return [
    { x: roundMm(min.x), y: roundMm(min.y) },
    { x: roundMm(max.x), y: roundMm(min.y) },
    { x: roundMm(max.x), y: roundMm(max.y) },
    { x: roundMm(min.x), y: roundMm(max.y) },
    { x: roundMm(min.x), y: roundMm(min.y) },
  ];
}

function supportNote(settings: FilamentSupportSettings, layerHeightMm: number, nozzleMm: number, count: number): string {
  if (!settings.enabled) {
    return `Filament supports are off. Local plan uses ${layerHeightMm} mm layers and a ${nozzleMm} mm nozzle.`;
  }
  return `Filament supports on: ${settings.style}, ${settings.spacingMm} mm spacing, ${settings.overhangDeg}° from vertical, ${settings.thicknessMm} mm thick. Bead width follows the ${nozzleMm} mm nozzle and ${layerHeightMm} mm layers. ${count} layers carry supports.`;
}

/**
 * Local FDM slice. Model loops follow the mesh. Supports, when on, are
 * filament columns sized from nozzle width and layer height.
 */
export function planFilamentSlice(input: {
  mesh: CompiledMesh;
  profile: PrinterProfile;
  supports: FilamentSupportSettings;
  layerHeightMm?: number;
  maxLayers?: number;
}): SlicePlan {
  const profile = input.profile;
  const settings = clampFilamentSupports(input.supports, profile.nozzleDiameterMm);
  const height = input.mesh.bounds.max.z - input.mesh.bounds.min.z;
  let layerHeightMm = sliceLayerHeightMm(profile, input.layerHeightMm);
  if (!(height > 0)) {
    return {
      source: 'plan',
      kinematics: 'FDM',
      layerHeightMm,
      layers: [],
      note: 'The mesh has no sliceable height.',
    };
  }
  const cap = input.maxLayers ?? 4_000;
  let count = Math.ceil((height - 1e-6) / layerHeightMm);
  let coarsened = false;
  if (count > cap) {
    layerHeightMm = roundMm(height / cap);
    count = cap;
    coarsened = true;
  }
  count = Math.max(1, count);

  const pixelMm = Math.max(profile.nozzleDiameterMm, 0.2);
  const size = occupancySize(input.mesh, pixelMm);
  const triangles = meshTriangles(input.mesh);
  const masks: Occupancy[] = [];
  const layers: SliceLayer[] = [];
  for (let index = 0; index < count; index += 1) {
    const z = roundMm(Math.min(input.mesh.bounds.max.z, input.mesh.bounds.min.z + layerHeightMm * (index + 1)));
    const grid: Occupancy = { ...size, filled: new Uint8Array(size.width * size.height) };
    fillOccupancy(grid, triangles, Math.max(input.mesh.bounds.min.z + 1e-3, z - layerHeightMm * 0.5));
    masks.push(grid);
    const loops = contourLoops(grid);
    const walls = loops.length > 0 ? loops : [rectangle(input.mesh.bounds)].filter((loop) => loop.length > 0);
    layers.push({
      index,
      zMm: z,
      loops: [
        ...walls,
        ...infillLoops({
          bounds: input.mesh.bounds,
          profile,
          layerIndex: index,
          zMm: z,
          mesh: input.mesh,
        }),
      ],
      supportLoops: [],
    });
  }

  let supportLayers = 0;
  if (settings.enabled) {
    const expansionPx = (layerHeightMm * Math.tan((settings.overhangDeg * Math.PI) / 180)) / pixelMm;
    const gapLayers = 1;
    const needed = masks.map((grid) => new Uint8Array(grid.filled.length));
    for (let index = 1; index < masks.length; index += 1) {
      const current = masks[index];
      const below = masks[index - 1];
      if (!current || !below) continue;
      const supported = dilate(below.filled, current.width, current.height, expansionPx);
      const contact = new Uint8Array(current.filled.length);
      let any = false;
      for (let pixel = 0; pixel < contact.length; pixel += 1) {
        if (current.filled[pixel] && !supported[pixel]) {
          contact[pixel] = 1;
          any = true;
        }
      }
      if (!any) continue;
      for (let drop = index - gapLayers; drop >= 0; drop -= 1) {
        const dest = needed[drop];
        const model = masks[drop];
        if (!dest || !model) continue;
        let landed = true;
        for (let pixel = 0; pixel < contact.length; pixel += 1) {
          if (!contact[pixel]) continue;
          if (model.filled[pixel]) continue;
          dest[pixel] = 1;
          landed = false;
        }
        if (landed) break;
      }
    }

    const mergeMm = settings.spacingMm * (settings.style === 'tree' ? 1.6 : 1);
    for (let index = 0; index < layers.length; index += 1) {
      const layer = layers[index];
      const grid = masks[index];
      const mask = needed[index];
      if (!layer || !grid || !mask) continue;
      if (!mask.some((value) => value === 1)) continue;
      const occupancy: Occupancy = { ...grid, filled: mask };
      let loops: SlicePoint[][] = [];
      if (settings.style === 'tree') {
        const rise = layers.length - 1 - index;
        const merge = mergeMm + rise * pixelMm * 0.15;
        loops = treeLoops(clusterMask(occupancy, mask, settings.spacingMm), settings.thicknessMm, merge);
      } else {
        loops = hatchMask(occupancy, mask, settings.spacingMm, settings.style === 'grid');
        loops = thickenLoops(loops, settings.thicknessMm, profile.nozzleDiameterMm);
      }
      layer.supportLoops = loops;
      if (loops.length > 0) supportLayers += 1;
    }
  }

  const coarsenedNote = coarsened ? ' Layer height was raised so the preview stays readable.' : '';
  return {
    source: 'plan',
    kinematics: 'FDM',
    layerHeightMm,
    layers,
    note: `${supportNote(settings, layerHeightMm, profile.nozzleDiameterMm, supportLayers)} ${infillNote(profile)}${coarsenedNote}`
      .replace(/\s+/g, ' ')
      .trim(),
  };
}
