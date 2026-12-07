import type { CompiledMesh } from '../geometry/mesh.js';

export interface LayerBitmap {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  filledPixels: number;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * Top-down picture of the mesh cut at `zMm`, drawn on the bed.
 * Filled pixels are the plastic or resin at that height, not a toolpath stroke.
 */
export function rasterizeLayer(input: {
  mesh: CompiledMesh;
  zMm: number;
  bed: { x: number; y: number };
  color: Rgb;
  longEdge?: number;
}): LayerBitmap {
  const longEdge = input.longEdge ?? 220;
  const bedX = Math.max(input.bed.x, 1);
  const bedY = Math.max(input.bed.y, 1);
  const width = bedX >= bedY ? longEdge : Math.max(8, Math.round((longEdge * bedX) / bedY));
  const height = bedY >= bedX ? longEdge : Math.max(8, Math.round((longEdge * bedY) / bedX));
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    rgba[pixel * 4] = 20;
    rgba[pixel * 4 + 1] = 18;
    rgba[pixel * 4 + 2] = 15;
    rgba[pixel * 4 + 3] = 255;
  }
  strokeBed(rgba, width, height);

  const segments = planeSegments(input.mesh, input.zMm);
  const filled = fillSegments(rgba, width, height, bedX, bedY, segments, input.color);
  fillCoplanar(rgba, width, height, bedX, bedY, input.mesh, input.zMm, input.color);
  return { width, height, rgba, filledPixels: filled };
}

function strokeBed(rgba: Uint8ClampedArray, width: number, height: number): void {
  const paint = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = (y * width + x) * 4;
    rgba[offset] = 90;
    rgba[offset + 1] = 78;
    rgba[offset + 2] = 58;
  };
  for (let x = 0; x < width; x += 1) {
    paint(x, 0);
    paint(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    paint(0, y);
    paint(width - 1, y);
  }
}

function paint(rgba: Uint8ClampedArray, width: number, height: number, x: number, y: number, color: Rgb): void {
  if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return;
  const offset = (y * width + x) * 4;
  rgba[offset] = color.r;
  rgba[offset + 1] = color.g;
  rgba[offset + 2] = color.b;
  rgba[offset + 3] = 255;
}

interface Xy {
  x: number;
  y: number;
  z: number;
}

function vertexAt(mesh: CompiledMesh, index: number): Xy {
  return {
    x: mesh.positions[index * 3] ?? 0,
    y: mesh.positions[index * 3 + 1] ?? 0,
    z: mesh.positions[index * 3 + 2] ?? 0,
  };
}

function planeSegments(mesh: CompiledMesh, zMm: number): Array<[Xy, Xy]> {
  const segments: Array<[Xy, Xy]> = [];
  const indices = mesh.indices;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = vertexAt(mesh, indices[triangle] ?? 0);
    const b = vertexAt(mesh, indices[triangle + 1] ?? 0);
    const c = vertexAt(mesh, indices[triangle + 2] ?? 0);
    if (Math.abs(a.z - zMm) < 1e-4 && Math.abs(b.z - zMm) < 1e-4 && Math.abs(c.z - zMm) < 1e-4) continue;
    const hits: Xy[] = [];
    const edges: Array<[Xy, Xy]> = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [start, end] of edges) {
      const dz = end.z - start.z;
      if (Math.abs(dz) < 1e-9) continue;
      const t = (zMm - start.z) / dz;
      if (t < -1e-5 || t > 1 + 1e-5) continue;
      const clamped = Math.min(1, Math.max(0, t));
      hits.push({
        x: start.x + (end.x - start.x) * clamped,
        y: start.y + (end.y - start.y) * clamped,
        z: zMm,
      });
    }
    const unique: Xy[] = [];
    for (const hit of hits) {
      if (!unique.some((point) => Math.hypot(point.x - hit.x, point.y - hit.y) < 1e-4)) unique.push(hit);
    }
    const first = unique[0];
    const second = unique[1];
    if (first && second) segments.push([first, second]);
  }
  return segments;
}

function fillSegments(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bedX: number,
  bedY: number,
  segments: Array<[Xy, Xy]>,
  color: Rgb,
): number {
  let filled = 0;
  for (let py = 1; py < height - 1; py += 1) {
    const worldY = bedY / 2 - ((py + 0.5) / height) * bedY;
    const crossings: number[] = [];
    for (const [start, end] of segments) {
      const y0 = start.y;
      const y1 = end.y;
      const low = Math.min(y0, y1);
      const high = Math.max(y0, y1);
      if (worldY < low || worldY >= high) continue;
      const t = (worldY - y0) / (y1 - y0);
      crossings.push(start.x + (end.x - start.x) * t);
    }
    crossings.sort((a, b) => a - b);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const left = crossings[pair];
      const right = crossings[pair + 1];
      if (left === undefined || right === undefined || right - left < 1e-4) continue;
      const px0 = Math.max(1, Math.ceil(((left + bedX / 2) / bedX) * width));
      const px1 = Math.min(width - 2, Math.floor(((right + bedX / 2) / bedX) * width));
      for (let px = px0; px <= px1; px += 1) {
        paint(rgba, width, height, px, py, color);
        filled += 1;
      }
    }
  }
  return filled;
}

function fillCoplanar(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bedX: number,
  bedY: number,
  mesh: CompiledMesh,
  zMm: number,
  color: Rgb,
): void {
  const indices = mesh.indices;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = vertexAt(mesh, indices[triangle] ?? 0);
    const b = vertexAt(mesh, indices[triangle + 1] ?? 0);
    const c = vertexAt(mesh, indices[triangle + 2] ?? 0);
    if (Math.abs(a.z - zMm) > 1e-3 || Math.abs(b.z - zMm) > 1e-3 || Math.abs(c.z - zMm) > 1e-3) continue;
    const ax = ((a.x + bedX / 2) / bedX) * width;
    const ay = ((bedY / 2 - a.y) / bedY) * height;
    const bx = ((b.x + bedX / 2) / bedX) * width;
    const by = ((bedY / 2 - b.y) / bedY) * height;
    const cx = ((c.x + bedX / 2) / bedX) * width;
    const cy = ((bedY / 2 - c.y) / bedY) * height;
    const minX = Math.max(1, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(width - 2, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(1, Math.floor(Math.min(ay, by, cy)));
    const maxY = Math.min(height - 2, Math.ceil(Math.max(ay, by, cy)));
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) continue;
    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        const w0 = ((bx - ax) * (py + 0.5 - ay) - (by - ay) * (px + 0.5 - ax)) / area;
        const w1 = ((cx - bx) * (py + 0.5 - by) - (cy - by) * (px + 0.5 - bx)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 >= -0.01 && w1 >= -0.01 && w2 >= -0.01) paint(rgba, width, height, px, py, color);
      }
    }
  }
}
