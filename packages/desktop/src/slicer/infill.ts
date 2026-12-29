import {
  infillPatternLabel,
  infillPatternPresets,
  type InfillPattern,
  type PrinterProfile,
} from '@nodestudio/shared';
import type { CompiledMesh, MeshBounds } from '../geometry/mesh.js';
import { planeSegments } from './layer-image.js';
import type { SlicePoint } from './slice-plan.js';

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function token(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

/** Pattern the local slice draws. Custom names that match a preset use that preset. */
export function localInfillPattern(profile: {
  infillPattern: InfillPattern;
  infillCustomPattern: string;
}): InfillPattern | 'custom' {
  if (profile.infillPattern !== 'custom') return profile.infillPattern;
  const named = token(profile.infillCustomPattern);
  if (named.length === 0) return 'custom';
  for (const preset of infillPatternPresets) {
    if (token(preset) === named || token(infillPatternLabel(preset)) === named) return preset;
  }
  return 'custom';
}

export function infillSpacingMm(densityPercent: number, nozzleDiameterMm: number): number {
  const density = Math.min(100, Math.max(0, densityPercent));
  const line = Math.max(nozzleDiameterMm, 0.05);
  if (!(density > 0)) return Number.POSITIVE_INFINITY;
  if (density >= 100) return line;
  return line / (density / 100);
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function insetBox(bounds: MeshBounds, insetMm: number): Box | null {
  const minX = bounds.min.x + insetMm;
  const minY = bounds.min.y + insetMm;
  const maxX = bounds.max.x - insetMm;
  const maxY = bounds.max.y - insetMm;
  if (!(maxX - minX > 0.2) || !(maxY - minY > 0.2)) return null;
  return { minX, minY, maxX, maxY };
}

function clipLine(box: Box, x0: number, y0: number, x1: number, y1: number): SlicePoint[] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const edges: Array<[number, number]> = [
    [-dx, x0 - box.minX],
    [dx, box.maxX - x0],
    [-dy, y0 - box.minY],
    [dy, box.maxY - y0],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  if (t1 - t0 < 1e-6) return null;
  return [
    { x: roundMm(x0 + dx * t0), y: roundMm(y0 + dy * t0) },
    { x: roundMm(x0 + dx * t1), y: roundMm(y0 + dy * t1) },
  ];
}

function hatch(box: Box, angleDeg: number, spacing: number, offset = 0): SlicePoint[][] {
  if (!(spacing > 0) || !Number.isFinite(spacing)) return [];
  const angle = (angleDeg * Math.PI) / 180;
  const dirX = Math.cos(angle);
  const dirY = Math.sin(angle);
  const normX = -dirY;
  const normY = dirX;
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ];
  let minProj = Infinity;
  let maxProj = -Infinity;
  for (const corner of corners) {
    const proj = corner.x * normX + corner.y * normY;
    minProj = Math.min(minProj, proj);
    maxProj = Math.max(maxProj, proj);
  }
  const span = Math.hypot(box.maxX - box.minX, box.maxY - box.minY) + spacing;
  const loops: SlicePoint[][] = [];
  const start = minProj + ((offset % spacing) + spacing) % spacing;
  for (let proj = start; proj <= maxProj + 1e-6; proj += spacing) {
    const cx = normX * proj;
    const cy = normY * proj;
    const clipped = clipLine(box, cx - dirX * span, cy - dirY * span, cx + dirX * span, cy + dirY * span);
    if (clipped && Math.hypot(clipped[1]!.x - clipped[0]!.x, clipped[1]!.y - clipped[0]!.y) > 0.2) {
      loops.push(clipped);
    }
  }
  return loops;
}

function concentric(box: Box, spacing: number): SlicePoint[][] {
  const loops: SlicePoint[][] = [];
  let inset = 0;
  while (true) {
    const minX = box.minX + inset;
    const minY = box.minY + inset;
    const maxX = box.maxX - inset;
    const maxY = box.maxY - inset;
    if (!(maxX - minX > 0.2) || !(maxY - minY > 0.2)) break;
    loops.push([
      { x: roundMm(minX), y: roundMm(minY) },
      { x: roundMm(maxX), y: roundMm(minY) },
      { x: roundMm(maxX), y: roundMm(maxY) },
      { x: roundMm(minX), y: roundMm(maxY) },
      { x: roundMm(minX), y: roundMm(minY) },
    ]);
    inset += spacing;
    if (inset > Math.max(box.maxX - box.minX, box.maxY - box.minY)) break;
  }
  return loops;
}

function gyroid(box: Box, spacing: number, zMm: number): SlicePoint[][] {
  const period = Math.max(spacing * 2, 1.2);
  const amplitude = Math.min(spacing * 0.45, period * 0.35);
  const phase = (zMm / period) * Math.PI * 2;
  const loops: SlicePoint[][] = [];
  const step = Math.max(0.4, spacing * 0.35);
  for (let y = box.minY; y <= box.maxY + 1e-6; y += spacing) {
    const line: SlicePoint[] = [];
    for (let x = box.minX; x <= box.maxX + 1e-6; x += step) {
      const wave = amplitude * Math.sin((x / period) * Math.PI * 2 + phase + y / period);
      const yy = Math.min(box.maxY, Math.max(box.minY, y + wave));
      line.push({ x: roundMm(Math.min(box.maxX, x)), y: roundMm(yy) });
    }
    if (line.length > 1) loops.push(line);
  }
  for (let x = box.minX; x <= box.maxX + 1e-6; x += spacing) {
    const line: SlicePoint[] = [];
    for (let y = box.minY; y <= box.maxY + 1e-6; y += step) {
      const wave = amplitude * Math.cos((y / period) * Math.PI * 2 + phase + x / period);
      const xx = Math.min(box.maxX, Math.max(box.minX, x + wave));
      line.push({ x: roundMm(xx), y: roundMm(Math.min(box.maxY, y)) });
    }
    if (line.length > 1) loops.push(line);
  }
  return loops;
}

function cubicShift(layerIndex: number, spacing: number, divisor: number): number {
  const period = Math.max(1, Math.round(divisor));
  return ((layerIndex % period) / period) * spacing;
}

function customAngle(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 33 + name.charCodeAt(index)) >>> 0;
  }
  return 15 + (hash % 70);
}

function patternLoops(
  pattern: InfillPattern | 'custom',
  box: Box,
  spacing: number,
  layerIndex: number,
  zMm: number,
  customName: string,
): SlicePoint[][] {
  if (pattern === 'grid') return [...hatch(box, 0, spacing), ...hatch(box, 90, spacing)];
  if (pattern === 'triangle') return [...hatch(box, 0, spacing), ...hatch(box, 60, spacing), ...hatch(box, 120, spacing)];
  if (pattern === 'triHexagon') {
    const shift = (layerIndex % 2) * (spacing / 2);
    return [...hatch(box, 0, spacing, shift), ...hatch(box, 60, spacing, shift), ...hatch(box, 120, spacing)];
  }
  if (pattern === 'cross') return [...hatch(box, 45, spacing), ...hatch(box, 135, spacing)];
  if (pattern === 'cross3d') {
    const angle = layerIndex % 2 === 0 ? 45 : 0;
    return [...hatch(box, angle, spacing), ...hatch(box, angle + 90, spacing)];
  }
  if (pattern === 'concentric') return concentric(box, spacing);
  if (pattern === 'gyroid') return gyroid(box, spacing, zMm);
  if (pattern === 'cubic') {
    const shift = cubicShift(layerIndex, spacing, 4);
    return [...hatch(box, 0, spacing, shift), ...hatch(box, 90, spacing, shift)];
  }
  if (pattern === 'quarterCubic') {
    const shift = cubicShift(layerIndex, spacing, 8);
    return [...hatch(box, 0, spacing, shift), ...hatch(box, 90, spacing, shift / 2)];
  }
  if (pattern === 'cubicSubdivision') {
    const shift = cubicShift(layerIndex, spacing, 4);
    const inner: Box = {
      minX: box.minX + (box.maxX - box.minX) * 0.25,
      minY: box.minY + (box.maxY - box.minY) * 0.25,
      maxX: box.maxX - (box.maxX - box.minX) * 0.25,
      maxY: box.maxY - (box.maxY - box.minY) * 0.25,
    };
    return [
      ...hatch(box, 0, spacing * 1.4, shift),
      ...hatch(box, 90, spacing * 1.4, shift),
      ...hatch(inner, 0, spacing * 0.7, shift),
      ...hatch(inner, 90, spacing * 0.7, shift),
    ];
  }
  if (pattern === 'octet') {
    return [...hatch(box, 45, spacing), ...hatch(box, 135, spacing), ...hatch(box, 0, spacing * 1.5)];
  }
  const angle = customAngle(customName || 'custom');
  return [...hatch(box, angle, spacing), ...hatch(box, angle + 90, spacing * 1.15)];
}

function pointInMesh(segments: Array<[{ x: number; y: number }, { x: number; y: number }]>, x: number, y: number): boolean {
  let inside = false;
  for (const [start, end] of segments) {
    const intersects = start.y > y !== end.y > y && x < ((end.x - start.x) * (y - start.y)) / (end.y - start.y + 1e-18) + start.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

function clipLoopToMesh(
  loop: SlicePoint[],
  segments: Array<[{ x: number; y: number }, { x: number; y: number }]>,
): SlicePoint[][] {
  if (loop.length < 2 || segments.length === 0) return loop.length >= 2 ? [loop] : [];
  const clipped: SlicePoint[][] = [];
  let current: SlicePoint[] = [];
  for (let index = 1; index < loop.length; index += 1) {
    const start = loop[index - 1];
    const end = loop[index];
    if (!start || !end) continue;
    const steps = Math.max(2, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 0.4));
    for (let step = 0; step <= steps; step += 1) {
      if (index > 1 && step === 0) continue;
      const t = step / steps;
      const point = { x: roundMm(start.x + (end.x - start.x) * t), y: roundMm(start.y + (end.y - start.y) * t) };
      if (pointInMesh(segments, point.x, point.y)) {
        current.push(point);
      } else if (current.length > 1) {
        clipped.push(current);
        current = [];
      } else {
        current = [];
      }
    }
  }
  if (current.length > 1) clipped.push(current);
  return clipped;
}

/**
 * Sparse infill polylines for one FDM layer, clipped to the part bounds.
 * When a mesh is given, lines stay inside that layer's solid and skip holes.
 * Density 0 returns no infill. Resin jobs should not call this.
 */
export function infillLoops(input: {
  bounds: MeshBounds;
  profile: PrinterProfile;
  layerIndex: number;
  zMm: number;
  mesh?: CompiledMesh;
}): SlicePoint[][] {
  if (input.profile.kinematics !== 'FDM') return [];
  const spacing = infillSpacingMm(input.profile.infillDensityPercent, input.profile.nozzleDiameterMm);
  if (!Number.isFinite(spacing)) return [];
  const box = insetBox(input.bounds, input.profile.nozzleDiameterMm);
  if (!box) return [];
  const pattern = localInfillPattern(input.profile);
  const loops = patternLoops(pattern, box, spacing, input.layerIndex, input.zMm, input.profile.infillCustomPattern);
  if (!input.mesh) return loops;
  const segments = planeSegments(input.mesh, input.zMm);
  if (segments.length === 0) return loops;
  return loops.flatMap((loop) => clipLoopToMesh(loop, segments));
}

export function infillNote(profile: PrinterProfile): string {
  if (profile.kinematics !== 'FDM') return '';
  const pattern =
    profile.infillPattern === 'custom'
      ? profile.infillCustomPattern.trim() || 'Custom'
      : infillPatternLabel(profile.infillPattern);
  return `Infill ${profile.infillDensityPercent}% ${pattern}.`;
}
