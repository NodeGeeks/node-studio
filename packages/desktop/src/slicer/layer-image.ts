import type { AntiAliasing } from '@nodestudio/shared';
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
const defaultBed: Rgb = { r: 20, g: 18, b: 15 };
const defaultStroke: Rgb = { r: 90, g: 78, b: 58 };

export function rasterizeLayer(input: {
  mesh: CompiledMesh;
  zMm: number;
  bed: { x: number; y: number };
  color: Rgb;
  longEdge?: number;
  bedColor?: Rgb;
  bedStroke?: Rgb;
}): LayerBitmap {
  const longEdge = input.longEdge ?? 220;
  const bedX = Math.max(input.bed.x, 1);
  const bedY = Math.max(input.bed.y, 1);
  const width = bedX >= bedY ? longEdge : Math.max(8, Math.round((longEdge * bedX) / bedY));
  const height = bedY >= bedX ? longEdge : Math.max(8, Math.round((longEdge * bedY) / bedX));
  const bedColor = input.bedColor ?? defaultBed;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let pixel = 0; pixel < width * height; pixel += 1) {
    rgba[pixel * 4] = bedColor.r;
    rgba[pixel * 4 + 1] = bedColor.g;
    rgba[pixel * 4 + 2] = bedColor.b;
    rgba[pixel * 4 + 3] = 255;
  }
  strokeBed(rgba, width, height, input.bedStroke ?? defaultStroke);

  const zMm = slicePlaneZ(input.mesh, input.zMm);
  const segments = planeSegments(input.mesh, zMm);
  const filled = fillSegments(rgba, width, height, bedX, bedY, segments, input.color);
  fillCoplanar(rgba, width, height, bedX, bedY, input.mesh, zMm, input.color);
  return { width, height, rgba, filledPixels: filled };
}

function strokeBed(rgba: Uint8ClampedArray, width: number, height: number, stroke: Rgb): void {
  const paint = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const offset = (y * width + x) * 4;
    rgba[offset] = stroke.r;
    rgba[offset + 1] = stroke.g;
    rgba[offset + 2] = stroke.b;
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

/**
 * Keep the top slice inside the mesh. A cut exactly on the highest vertex
 * otherwise misses the cap. Equator rings are handled by the half-open edge
 * test in {@link planeSegments}.
 */
function slicePlaneZ(mesh: CompiledMesh, zMm: number): number {
  const eps = 1e-4;
  const top = mesh.bounds.max.z;
  const bottom = mesh.bounds.min.z;
  if (!(top > bottom)) return zMm;
  if (zMm >= top - eps) return Math.max(bottom + eps, top - eps);
  return zMm;
}

function vertexAt(mesh: CompiledMesh, index: number): Xy {
  return {
    x: mesh.positions[index * 3] ?? 0,
    y: mesh.positions[index * 3 + 1] ?? 0,
    z: mesh.positions[index * 3 + 2] ?? 0,
  };
}

export function planeSegments(mesh: CompiledMesh, zMm: number): Array<[Xy, Xy]> {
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
      const crosses = (start.z <= zMm && end.z > zMm) || (end.z <= zMm && start.z > zMm);
      if (!crosses) continue;
      const t = (zMm - start.z) / dz;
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

export interface LayerMask {
  width: number;
  height: number;
  /** 0 is unexposed. 255 is a full exposure. Values between are anti-aliasing. */
  gray: Uint8Array;
  filledPixels: number;
}

/** Screen-sized mask. The long edge is in pixels, and the bed keeps its aspect. */
export function previewMaskSize(bed: { x: number; y: number }, longEdge: number): { width: number; height: number } {
  const bedX = Math.max(bed.x, 1);
  const bedY = Math.max(bed.y, 1);
  const width = bedX >= bedY ? longEdge : Math.max(8, Math.round((longEdge * bedX) / bedY));
  const height = bedY >= bedX ? longEdge : Math.max(8, Math.round((longEdge * bedY) / bedX));
  return { width, height };
}

/**
 * Printer mask for one resin layer. Bed X runs left to right. Bed Y runs
 * bottom to top in the mesh and top to bottom in the image. Off is a hard
 * threshold. Smooth, Sharpen, and Contrast keep gray edges.
 */
export function rasterizeMask(input: {
  mesh: CompiledMesh;
  zMm: number;
  bed: { x: number; y: number };
  antiAliasing: AntiAliasing;
  longEdge?: number;
  size?: { width: number; height: number };
}): LayerMask {
  const bedX = Math.max(input.bed.x, 1e-6);
  const bedY = Math.max(input.bed.y, 1e-6);
  const size = input.size ?? previewMaskSize({ x: bedX, y: bedY }, input.longEdge ?? 144);
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const samples = input.antiAliasing === 'off' ? 1 : 4;
  const coverage = new Float32Array(width * height);
  const zMm = slicePlaneZ(input.mesh, input.zMm);
  fillSpanCoverage(coverage, width, height, bedX, bedY, planeSegments(input.mesh, zMm), samples);
  fillCoplanarCoverage(coverage, width, height, bedX, bedY, input.mesh, zMm, samples);
  for (let index = 0; index < coverage.length; index += 1) {
    const value = coverage[index] ?? 0;
    coverage[index] = value < 0 ? 0 : value > 1 ? 1 : value;
  }
  const gray = applyAntiAliasing(coverage, width, height, input.antiAliasing);
  let filledPixels = 0;
  for (let index = 0; index < gray.length; index += 1) {
    if ((gray[index] ?? 0) > 0) filledPixels += 1;
  }
  return { width, height, gray, filledPixels };
}

/** Tint a mask for the layer preview. Full exposure uses `color`. Empty stays the bed. */
export function maskPreviewRgba(gray: Uint8Array, color: Rgb, bed: Rgb = defaultBed): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(gray.length * 4);
  for (let index = 0; index < gray.length; index += 1) {
    const blend = (gray[index] ?? 0) / 255;
    const offset = index * 4;
    rgba[offset] = Math.round(bed.r + (color.r - bed.r) * blend);
    rgba[offset + 1] = Math.round(bed.g + (color.g - bed.g) * blend);
    rgba[offset + 2] = Math.round(bed.b + (color.b - bed.b) * blend);
    rgba[offset + 3] = 255;
  }
  return rgba;
}

function fillSpanCoverage(
  coverage: Float32Array,
  width: number,
  height: number,
  bedX: number,
  bedY: number,
  segments: Array<[Xy, Xy]>,
  samples: number,
): void {
  if (segments.length === 0) return;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [start, end] of segments) {
    minY = Math.min(minY, start.y, end.y);
    maxY = Math.max(maxY, start.y, end.y);
  }
  if (!(maxY > minY)) return;
  const sampleRows = height * samples;
  const weight = 1 / samples;
  const rowFor = (worldY: number) => ((bedY / 2 - worldY) / bedY) * sampleRows - 0.5;
  const first = Math.max(0, Math.floor(rowFor(maxY)) - 1);
  const last = Math.min(sampleRows - 1, Math.ceil(rowFor(minY)) + 1);
  for (let sampleY = first; sampleY <= last; sampleY += 1) {
    const worldY = bedY / 2 - ((sampleY + 0.5) / sampleRows) * bedY;
    const crossings: number[] = [];
    for (const [start, end] of segments) {
      const low = Math.min(start.y, end.y);
      const high = Math.max(start.y, end.y);
      if (worldY < low || worldY >= high) continue;
      const t = (worldY - start.y) / (end.y - start.y);
      crossings.push(start.x + (end.x - start.x) * t);
    }
    crossings.sort((a, b) => a - b);
    const row = Math.floor(sampleY / samples);
    for (let pair = 0; pair + 1 < crossings.length; pair += 2) {
      const left = crossings[pair];
      const right = crossings[pair + 1];
      if (left === undefined || right === undefined) continue;
      const x0 = ((Math.min(left, right) + bedX / 2) / bedX) * width;
      const x1 = ((Math.max(left, right) + bedX / 2) / bedX) * width;
      addSpan(coverage, width, row, x0, x1, weight);
    }
  }
}

function addSpan(
  coverage: Float32Array,
  width: number,
  y: number,
  x0: number,
  x1: number,
  weight: number,
): void {
  if (!(x1 > x0) || y < 0) return;
  const left = Math.max(0, x0);
  const right = Math.min(width, x1);
  if (!(right > left)) return;
  const start = Math.floor(left);
  const end = Math.min(width - 1, Math.ceil(right) - 1);
  const base = y * width;
  for (let x = start; x <= end; x += 1) {
    const overlap = Math.min(right, x + 1) - Math.max(left, x);
    if (overlap <= 0) continue;
    const index = base + x;
    coverage[index] = (coverage[index] ?? 0) + overlap * weight;
  }
}

function fillCoplanarCoverage(
  coverage: Float32Array,
  width: number,
  height: number,
  bedX: number,
  bedY: number,
  mesh: CompiledMesh,
  zMm: number,
  samples: number,
): void {
  const indices = mesh.indices;
  const weight = 1 / (samples * samples);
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
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy)));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) continue;
    for (let py = minY; py <= maxY; py += 1) {
      for (let px = minX; px <= maxX; px += 1) {
        let hits = 0;
        for (let sy = 0; sy < samples; sy += 1) {
          for (let sx = 0; sx < samples; sx += 1) {
            const x = px + (sx + 0.5) / samples;
            const y = py + (sy + 0.5) / samples;
            const w0 = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / area;
            const w1 = ((cx - bx) * (y - by) - (cy - by) * (x - bx)) / area;
            const w2 = 1 - w0 - w1;
            if (w0 >= -1e-4 && w1 >= -1e-4 && w2 >= -1e-4) hits += 1;
          }
        }
        if (hits === 0) continue;
        const index = py * width + px;
        coverage[index] = (coverage[index] ?? 0) + hits * weight;
      }
    }
  }
}

function applyAntiAliasing(
  coverage: Float32Array,
  width: number,
  height: number,
  mode: AntiAliasing,
): Uint8Array {
  const gray = new Uint8Array(coverage.length);
  if (mode === 'off') {
    for (let index = 0; index < coverage.length; index += 1) gray[index] = (coverage[index] ?? 0) >= 0.5 ? 255 : 0;
    return gray;
  }
  const blurred = mode === 'smooth' ? null : boxBlur(coverage, width, height);
  for (let index = 0; index < coverage.length; index += 1) {
    const solid = coverage[index] ?? 0;
    const soft = blurred ? (blurred[index] ?? 0) : solid;
    let value = solid;
    if (mode === 'sharpen') value = solid + 1.75 * (solid - soft);
    else if (mode === 'contrast') value = (soft - 0.5) * 2.4 + 0.5;
    gray[index] = coverageToByte(value);
  }
  return gray;
}

function coverageToByte(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 255;
  return Math.round(value * 255);
}

function boxBlur(source: Float32Array, width: number, height: number): Float32Array {
  const blurred = new Float32Array(source.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = Math.min(height - 1, Math.max(0, y + dy));
        const row = yy * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = Math.min(width - 1, Math.max(0, x + dx));
          sum += source[row + xx] ?? 0;
        }
      }
      blurred[y * width + x] = sum / 9;
    }
  }
  return blurred;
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
