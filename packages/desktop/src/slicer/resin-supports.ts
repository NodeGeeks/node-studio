import type { PrinterProfile } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';

/** Lychee-style resin support presets. These are not FDM tree or grid supports. */
export type ResinSupportStyle = 'light' | 'medium' | 'heavy';

export interface ResinSupportSettings {
  style: ResinSupportStyle;
  /** How far the tip enters the model, millimetres. */
  tipPenetrationMm: number;
  /** Foot diameter on the bed, millimetres. */
  baseSizeMm: number;
  /** Pillar diameter, millimetres. */
  thicknessMm: number;
  /** Minimum XY gap between auto supports, millimetres. */
  spacingMm: number;
  /** Cross braces between nearby pillars. */
  bridges: boolean;
}

export interface ResinSupport {
  id: string;
  x: number;
  y: number;
  /** Z where the tip meets the model. */
  contactZ: number;
  /** Z where the pillar starts. 0 is the bed. */
  baseZ: number;
  source: 'overhang' | 'island' | 'manual';
}

export interface ResinSupportBridge {
  id: string;
  aId: string;
  bId: string;
  zMm: number;
  manual: boolean;
}

export interface ResinSupportPlan {
  settings: ResinSupportSettings;
  supports: ResinSupport[];
  bridges: ResinSupportBridge[];
}

const stylePresets: Record<ResinSupportStyle, Omit<ResinSupportSettings, 'style' | 'bridges'>> = {
  light: { tipPenetrationMm: 0.2, baseSizeMm: 4, thicknessMm: 0.8, spacingMm: 6 },
  medium: { tipPenetrationMm: 0.3, baseSizeMm: 6, thicknessMm: 1.2, spacingMm: 4 },
  heavy: { tipPenetrationMm: 0.4, baseSizeMm: 8, thicknessMm: 1.8, spacingMm: 2.5 },
};

export const defaultResinSupportSettings: ResinSupportSettings = {
  style: 'medium',
  ...stylePresets.medium,
  bridges: true,
};

export function isResinSupportStyle(value: unknown): value is ResinSupportStyle {
  return value === 'light' || value === 'medium' || value === 'heavy';
}

/** Apply a style preset. Bridges stay as the user left them. */
export function settingsForStyle(style: ResinSupportStyle, bridges: boolean): ResinSupportSettings {
  return { style, ...stylePresets[style], bridges };
}

export function resinSupportFloorMm(profile: PrinterProfile): number {
  return Math.max(0.05, (profile.xyResolutionMicrons / 1000) * 4);
}

export function clampResinSupportSettings(
  settings: ResinSupportSettings,
  profile: PrinterProfile,
): ResinSupportSettings {
  const floor = resinSupportFloorMm(profile);
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  return {
    style: isResinSupportStyle(settings.style) ? settings.style : 'medium',
    tipPenetrationMm: clamp(settings.tipPenetrationMm, 0.05, 2),
    baseSizeMm: clamp(settings.baseSizeMm, floor * 2, 20),
    thicknessMm: clamp(settings.thicknessMm, floor, 6),
    spacingMm: clamp(settings.spacingMm, floor * 2, 20),
    bridges: Boolean(settings.bridges),
  };
}

interface Vec {
  x: number;
  y: number;
  z: number;
}

interface Face {
  a: Vec;
  b: Vec;
  c: Vec;
  normal: Vec;
  centroid: Vec;
}

function vertex(mesh: CompiledMesh, index: number): Vec {
  return {
    x: mesh.positions[index * 3] ?? 0,
    y: mesh.positions[index * 3 + 1] ?? 0,
    z: mesh.positions[index * 3 + 2] ?? 0,
  };
}

function sub(a: Vec, b: Vec): Vec {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross(a: Vec, b: Vec): Vec {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function dot(a: Vec, b: Vec): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function unit(value: Vec): Vec | null {
  const length = Math.hypot(value.x, value.y, value.z);
  if (length < 1e-9) return null;
  return { x: value.x / length, y: value.y / length, z: value.z / length };
}

function meshFaces(mesh: CompiledMesh): Face[] {
  const faces: Face[] = [];
  const indices = mesh.indices;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = vertex(mesh, indices[triangle] ?? 0);
    const b = vertex(mesh, indices[triangle + 1] ?? 0);
    const c = vertex(mesh, indices[triangle + 2] ?? 0);
    const normal = unit(cross(sub(b, a), sub(c, a)));
    if (!normal) continue;
    faces.push({
      a,
      b,
      c,
      normal,
      centroid: { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3, z: (a.z + b.z + c.z) / 3 },
    });
  }
  return faces;
}

function rayHit(origin: Vec, direction: Vec, a: Vec, b: Vec, c: Vec): number | null {
  const edge1 = sub(b, a);
  const edge2 = sub(c, a);
  const pvec = cross(direction, edge2);
  const det = dot(edge1, pvec);
  if (Math.abs(det) < 1e-8) return null;
  const inverse = 1 / det;
  const tvec = sub(origin, a);
  const u = dot(tvec, pvec) * inverse;
  if (u < -1e-4 || u > 1 + 1e-4) return null;
  const qvec = cross(tvec, edge1);
  const v = dot(direction, qvec) * inverse;
  if (v < -1e-4 || u + v > 1 + 1e-4) return null;
  const distance = dot(edge2, qvec) * inverse;
  return distance > 1e-4 ? distance : null;
}

/** First hit below `fromZ` at this XY, or null if the ray reaches the bed. */
function dropZ(faces: Face[], x: number, y: number, fromZ: number): number {
  const origin = { x, y, z: fromZ };
  const direction = { x: 0, y: 0, z: -1 };
  let nearest: number | null = null;
  for (const face of faces) {
    const minX = Math.min(face.a.x, face.b.x, face.c.x) - 0.05;
    const maxX = Math.max(face.a.x, face.b.x, face.c.x) + 0.05;
    const minY = Math.min(face.a.y, face.b.y, face.c.y) - 0.05;
    const maxY = Math.max(face.a.y, face.b.y, face.c.y) + 0.05;
    if (x < minX || x > maxX || y < minY || y > maxY) continue;
    const distance = rayHit(origin, direction, face.a, face.b, face.c);
    if (distance === null) continue;
    const hitZ = fromZ - distance;
    if (hitZ >= fromZ - 0.05) continue;
    if (nearest === null || hitZ > nearest) nearest = hitZ;
  }
  return nearest ?? 0;
}

function planeSegments(mesh: CompiledMesh, zMm: number): Array<[{ x: number; y: number }, { x: number; y: number }]> {
  const segments: Array<[{ x: number; y: number }, { x: number; y: number }]> = [];
  const indices = mesh.indices;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = vertex(mesh, indices[triangle] ?? 0);
    const b = vertex(mesh, indices[triangle + 1] ?? 0);
    const c = vertex(mesh, indices[triangle + 2] ?? 0);
    if (Math.abs(a.z - zMm) < 1e-4 && Math.abs(b.z - zMm) < 1e-4 && Math.abs(c.z - zMm) < 1e-4) continue;
    const hits: Array<{ x: number; y: number }> = [];
    for (const [start, end] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const dz = end.z - start.z;
      if (Math.abs(dz) < 1e-9) continue;
      const t = (zMm - start.z) / dz;
      if (t < -1e-5 || t > 1 + 1e-5) continue;
      const clamped = Math.min(1, Math.max(0, t));
      hits.push({
        x: start.x + (end.x - start.x) * clamped,
        y: start.y + (end.y - start.y) * clamped,
      });
    }
    const unique: Array<{ x: number; y: number }> = [];
    for (const hit of hits) {
      if (!unique.some((point) => Math.hypot(point.x - hit.x, point.y - hit.y) < 1e-4)) unique.push(hit);
    }
    const first = unique[0];
    const second = unique[1];
    if (first && second) segments.push([first, second]);
  }
  return segments;
}

function fillOccupancy(
  occupied: Uint8Array,
  cols: number,
  rows: number,
  originX: number,
  originY: number,
  cell: number,
  segments: Array<[{ x: number; y: number }, { x: number; y: number }]>,
): void {
  occupied.fill(0);
  if (segments.length === 0) return;
  for (let row = 0; row < rows; row += 1) {
    const worldY = originY + (row + 0.5) * cell;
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
      if (left === undefined || right === undefined) continue;
      const c0 = Math.max(0, Math.floor((Math.min(left, right) - originX) / cell));
      const c1 = Math.min(cols - 1, Math.floor((Math.max(left, right) - originX) / cell));
      for (let col = c0; col <= c1; col += 1) occupied[row * cols + col] = 1;
    }
  }
}

function supportedBelow(previous: Uint8Array, cols: number, rows: number, col: number, row: number): boolean {
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const x = col + dx;
      const y = row + dy;
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      if (previous[y * cols + x]) return true;
    }
  }
  return false;
}

interface Candidate {
  x: number;
  y: number;
  contactZ: number;
  source: 'overhang' | 'island';
}

function overhangCandidates(faces: Face[]): Candidate[] {
  const found: Candidate[] = [];
  for (const face of faces) {
    if (face.normal.z > -0.35) continue;
    if (face.centroid.z < 0.45) continue;
    found.push({ x: face.centroid.x, y: face.centroid.y, contactZ: face.centroid.z, source: 'overhang' });
  }
  return found;
}

function islandCandidates(mesh: CompiledMesh, spacingMm: number): Candidate[] {
  const cell = Math.max(0.6, spacingMm / 3);
  const pad = cell;
  const originX = mesh.bounds.min.x - pad;
  const originY = mesh.bounds.min.y - pad;
  const cols = Math.max(2, Math.ceil((mesh.bounds.max.x - mesh.bounds.min.x + pad * 2) / cell));
  const rows = Math.max(2, Math.ceil((mesh.bounds.max.y - mesh.bounds.min.y + pad * 2) / cell));
  const step = Math.max(0.4, Math.min(1.2, (mesh.bounds.max.z - mesh.bounds.min.z) / 40 || 0.4));
  const previous = new Uint8Array(cols * rows);
  const current = new Uint8Array(cols * rows);
  const found: Candidate[] = [];
  const startZ = Math.max(step, mesh.bounds.min.z + step);
  for (let z = startZ; z <= mesh.bounds.max.z + 1e-6; z += step) {
    fillOccupancy(current, cols, rows, originX, originY, cell, planeSegments(mesh, z));
    const island = new Uint8Array(cols * rows);
    let islandCount = 0;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const index = row * cols + col;
        if (!current[index]) continue;
        if (supportedBelow(previous, cols, rows, col, row)) continue;
        island[index] = 1;
        islandCount += 1;
      }
    }
    if (islandCount > 0) {
      const seen = new Uint8Array(cols * rows);
      for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
          const start = row * cols + col;
          if (!island[start] || seen[start]) continue;
          let sumX = 0;
          let sumY = 0;
          let count = 0;
          const stack = [start];
          seen[start] = 1;
          while (stack.length > 0) {
            const index = stack.pop();
            if (index === undefined) break;
            const cx = index % cols;
            const cy = Math.floor(index / cols);
            sumX += originX + (cx + 0.5) * cell;
            sumY += originY + (cy + 0.5) * cell;
            count += 1;
            for (const [dx, dy] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ] as const) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
              const next = ny * cols + nx;
              if (!island[next] || seen[next]) continue;
              seen[next] = 1;
              stack.push(next);
            }
          }
          if (count > 0) {
            found.push({ x: sumX / count, y: sumY / count, contactZ: z, source: 'island' });
          }
        }
      }
    }
    previous.set(current);
  }
  return found;
}

function farEnough(kept: ResinSupport[], x: number, y: number, spacingMm: number): boolean {
  return kept.every((support) => Math.hypot(support.x - x, support.y - y) >= spacingMm - 1e-6);
}

function autoBridges(supports: ResinSupport[], spacingMm: number, thicknessMm: number): ResinSupportBridge[] {
  const bridges: ResinSupportBridge[] = [];
  const maxGap = Math.max(spacingMm * 2.2, thicknessMm * 4);
  for (let i = 0; i < supports.length; i += 1) {
    const a = supports[i];
    if (!a) continue;
    for (let j = i + 1; j < supports.length; j += 1) {
      const b = supports[j];
      if (!b) continue;
      const gap = Math.hypot(a.x - b.x, a.y - b.y);
      if (gap < spacingMm * 0.6 || gap > maxGap) continue;
      const top = Math.min(a.contactZ, b.contactZ) - 1.2;
      const bottom = Math.max(a.baseZ, b.baseZ) + 1.2;
      if (top - bottom < 1) continue;
      bridges.push({
        id: `bridge-${a.id}-${b.id}`,
        aId: a.id,
        bId: b.id,
        zMm: bottom + (top - bottom) * 0.45,
        manual: false,
      });
    }
  }
  return bridges;
}

/**
 * Auto resin supports for overhangs and islands.
 * Spacing, thickness, and the rest follow resin millimetres and the XY pixel.
 * Nozzle diameter is not read.
 */
export function generateResinSupports(input: {
  mesh: CompiledMesh;
  profile: PrinterProfile;
  settings: ResinSupportSettings;
}): ResinSupportPlan {
  if (input.profile.kinematics !== 'MSLA') {
    throw new Error('Resin supports are for MSLA profiles. Filament supports are a separate path.');
  }
  const settings = clampResinSupportSettings(input.settings, input.profile);
  const faces = meshFaces(input.mesh);
  const candidates = [...islandCandidates(input.mesh, settings.spacingMm), ...overhangCandidates(faces)];
  candidates.sort((a, b) => {
    if (a.source !== b.source) return a.source === 'island' ? -1 : 1;
    return b.contactZ - a.contactZ;
  });
  const supports: ResinSupport[] = [];
  for (const candidate of candidates) {
    if (!farEnough(supports, candidate.x, candidate.y, settings.spacingMm) && candidate.source !== 'island') continue;
    if (candidate.source === 'island' && !farEnough(supports, candidate.x, candidate.y, settings.spacingMm * 0.5)) {
      continue;
    }
    const baseZ = dropZ(faces, candidate.x, candidate.y, candidate.contactZ - 0.08);
    if (candidate.contactZ - baseZ < 0.6) continue;
    supports.push({
      id: `support-${supports.length + 1}`,
      x: candidate.x,
      y: candidate.y,
      contactZ: candidate.contactZ,
      baseZ,
      source: candidate.source,
    });
  }
  return {
    settings,
    supports,
    bridges: settings.bridges ? autoBridges(supports, settings.spacingMm, settings.thicknessMm) : [],
  };
}

export function addManualSupportBridge(
  plan: ResinSupportPlan,
  aId: string,
  bId: string,
): ResinSupportPlan {
  if (aId === bId) return plan;
  const a = plan.supports.find((support) => support.id === aId);
  const b = plan.supports.find((support) => support.id === bId);
  if (!a || !b) return plan;
  const exists = plan.bridges.some(
    (bridge) => (bridge.aId === aId && bridge.bId === bId) || (bridge.aId === bId && bridge.bId === aId),
  );
  if (exists) return plan;
  const top = Math.min(a.contactZ, b.contactZ) - 0.8;
  const bottom = Math.max(a.baseZ, b.baseZ) + 0.8;
  const zMm = top > bottom ? bottom + (top - bottom) * 0.5 : (a.contactZ + b.contactZ) / 2;
  return {
    ...plan,
    bridges: [
      ...plan.bridges,
      { id: `manual-${aId}-${bId}`, aId, bId, zMm, manual: true },
    ],
  };
}

const tipLengthMm = 2;
const baseHeightMm = 1.2;

export function supportRadiusAtZ(support: ResinSupport, settings: ResinSupportSettings, zMm: number): number {
  const tipTop = support.contactZ + settings.tipPenetrationMm;
  if (zMm < support.baseZ - 1e-4 || zMm > tipTop + 1e-4) return 0;
  const pillarR = settings.thicknessMm / 2;
  const baseR = settings.baseSizeMm / 2;
  const tipR = Math.max(settings.thicknessMm * 0.22, 0.12);
  const baseTop = support.baseZ + baseHeightMm;
  if (zMm <= baseTop) {
    const t = baseHeightMm <= 1e-6 ? 1 : (zMm - support.baseZ) / baseHeightMm;
    return baseR + (pillarR - baseR) * Math.min(1, Math.max(0, t));
  }
  const tipStart = Math.max(baseTop, support.contactZ - tipLengthMm);
  if (zMm < tipStart) return pillarR;
  const span = Math.max(1e-6, tipTop - tipStart);
  const t = (zMm - tipStart) / span;
  return pillarR + (tipR - pillarR) * Math.min(1, Math.max(0, t));
}

function paintDisk(
  gray: Uint8Array,
  width: number,
  height: number,
  bedX: number,
  bedY: number,
  x: number,
  y: number,
  radius: number,
): number {
  if (!(radius > 0)) return 0;
  const px = ((x + bedX / 2) / bedX) * width;
  const py = ((bedY / 2 - y) / bedY) * height;
  const rx = (radius / bedX) * width;
  const ry = (radius / bedY) * height;
  const x0 = Math.max(0, Math.floor(px - rx - 1));
  const x1 = Math.min(width - 1, Math.ceil(px + rx + 1));
  const y0 = Math.max(0, Math.floor(py - ry - 1));
  const y1 = Math.min(height - 1, Math.ceil(py + ry + 1));
  let painted = 0;
  for (let iy = y0; iy <= y1; iy += 1) {
    for (let ix = x0; ix <= x1; ix += 1) {
      const dx = (ix + 0.5 - px) / Math.max(rx, 1e-6);
      const dy = (iy + 0.5 - py) / Math.max(ry, 1e-6);
      if (dx * dx + dy * dy > 1) continue;
      const index = iy * width + ix;
      if ((gray[index] ?? 0) === 0) painted += 1;
      gray[index] = 255;
    }
  }
  return painted;
}

function paintCapsule(
  gray: Uint8Array,
  width: number,
  height: number,
  bedX: number,
  bedY: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
): number {
  const length = Math.hypot(bx - ax, by - ay);
  const steps = Math.max(2, Math.ceil(length / Math.max(radius, 0.2)));
  let painted = 0;
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    painted += paintDisk(gray, width, height, bedX, bedY, ax + (bx - ax) * t, ay + (by - ay) * t, radius);
  }
  return painted;
}

/** Paint support pillars, tips, bases, and bridges into a resin mask. */
export function paintResinSupports(input: {
  gray: Uint8Array;
  width: number;
  height: number;
  bed: { x: number; y: number };
  zMm: number;
  plan: ResinSupportPlan;
}): number {
  const bedX = Math.max(input.bed.x, 1e-6);
  const bedY = Math.max(input.bed.y, 1e-6);
  let painted = 0;
  for (const support of input.plan.supports) {
    const radius = supportRadiusAtZ(support, input.plan.settings, input.zMm);
    painted += paintDisk(input.gray, input.width, input.height, bedX, bedY, support.x, support.y, radius);
  }
  const braceR = Math.max(input.plan.settings.thicknessMm * 0.35, 0.15);
  for (const bridge of input.plan.bridges) {
    if (Math.abs(input.zMm - bridge.zMm) > braceR + 0.15) continue;
    const a = input.plan.supports.find((support) => support.id === bridge.aId);
    const b = input.plan.supports.find((support) => support.id === bridge.bId);
    if (!a || !b) continue;
    painted += paintCapsule(
      input.gray,
      input.width,
      input.height,
      bedX,
      bedY,
      a.x,
      a.y,
      b.x,
      b.y,
      braceR,
    );
  }
  return painted;
}

function pushVertex(positions: number[], x: number, y: number, z: number): number {
  const index = positions.length / 3;
  positions.push(x, y, z);
  return index;
}

function addCylinder(
  positions: number[],
  indices: number[],
  x: number,
  y: number,
  z0: number,
  z1: number,
  r0: number,
  r1: number,
  sides: number,
): void {
  if (z1 - z0 < 1e-4 || (r0 <= 0 && r1 <= 0)) return;
  const bottom: number[] = [];
  const top: number[] = [];
  for (let side = 0; side < sides; side += 1) {
    const angle = (side / sides) * Math.PI * 2;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    bottom.push(pushVertex(positions, x + c * r0, y + s * r0, z0));
    top.push(pushVertex(positions, x + c * r1, y + s * r1, z1));
  }
  const bottomCenter = pushVertex(positions, x, y, z0);
  const topCenter = pushVertex(positions, x, y, z1);
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    const b0 = bottom[side] ?? 0;
    const b1 = bottom[next] ?? 0;
    const t0 = top[side] ?? 0;
    const t1 = top[next] ?? 0;
    indices.push(b0, b1, t1, b0, t1, t0);
    indices.push(bottomCenter, b1, b0);
    indices.push(topCenter, t0, t1);
  }
}

function addBrace(
  positions: number[],
  indices: number[],
  a: ResinSupport,
  b: ResinSupport,
  zMm: number,
  radius: number,
): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-4) return;
  const nx = -dy / length;
  const ny = dx / length;
  const sides = 6;
  const ringA: number[] = [];
  const ringB: number[] = [];
  for (let side = 0; side < sides; side += 1) {
    const angle = (side / sides) * Math.PI * 2;
    const ox = nx * Math.cos(angle) * radius;
    const oy = ny * Math.cos(angle) * radius;
    const oz = Math.sin(angle) * radius;
    ringA.push(pushVertex(positions, a.x + ox, a.y + oy, zMm + oz));
    ringB.push(pushVertex(positions, b.x + ox, b.y + oy, zMm + oz));
  }
  for (let side = 0; side < sides; side += 1) {
    const next = (side + 1) % sides;
    const a0 = ringA[side] ?? 0;
    const a1 = ringA[next] ?? 0;
    const b0 = ringB[side] ?? 0;
    const b1 = ringB[next] ?? 0;
    indices.push(a0, b0, b1, a0, b1, a1);
  }
}

/** Preview mesh for the generated supports. Z is up, same as the part mesh. */
export function resinSupportMesh(plan: ResinSupportPlan): CompiledMesh | null {
  if (plan.supports.length === 0) return null;
  const positions: number[] = [];
  const indices: number[] = [];
  const sides = 10;
  for (const support of plan.supports) {
    const settings = plan.settings;
    const baseTop = support.baseZ + baseHeightMm;
    const tipTop = support.contactZ + settings.tipPenetrationMm;
    const tipStart = Math.max(baseTop, support.contactZ - tipLengthMm);
    const pillarR = settings.thicknessMm / 2;
    const baseR = settings.baseSizeMm / 2;
    const tipR = Math.max(settings.thicknessMm * 0.22, 0.12);
    addCylinder(positions, indices, support.x, support.y, support.baseZ, baseTop, baseR, pillarR, sides);
    addCylinder(positions, indices, support.x, support.y, baseTop, tipStart, pillarR, pillarR, sides);
    addCylinder(positions, indices, support.x, support.y, tipStart, tipTop, pillarR, tipR, sides);
  }
  const braceR = Math.max(plan.settings.thicknessMm * 0.35, 0.15);
  for (const bridge of plan.bridges) {
    const a = plan.supports.find((support) => support.id === bridge.aId);
    const b = plan.supports.find((support) => support.id === bridge.bId);
    if (!a || !b) continue;
    addBrace(positions, indices, a, b, bridge.zMm, braceR);
  }
  const pos = new Float32Array(positions);
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let index = 0; index < pos.length; index += 3) {
    minX = Math.min(minX, pos[index] ?? 0);
    minY = Math.min(minY, pos[index + 1] ?? 0);
    minZ = Math.min(minZ, pos[index + 2] ?? 0);
    maxX = Math.max(maxX, pos[index] ?? 0);
    maxY = Math.max(maxY, pos[index + 1] ?? 0);
    maxZ = Math.max(maxZ, pos[index + 2] ?? 0);
  }
  return {
    positions: pos,
    indices: new Uint32Array(indices),
    triangleCount: indices.length / 3,
    volumeMm3: 0,
    bounds: { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } },
  };
}

export function resinSupportNote(plan: ResinSupportPlan | null): string {
  if (!plan || plan.supports.length === 0) {
    return 'No resin supports yet. Generate supports for overhangs and islands.';
  }
  const manual = plan.bridges.filter((bridge) => bridge.manual).length;
  const bridges = plan.bridges.length;
  return `${plan.supports.length} resin supports, ${plan.settings.style}, tip ${plan.settings.tipPenetrationMm} mm into the model, base ${plan.settings.baseSizeMm} mm, thickness ${plan.settings.thicknessMm} mm, spacing ${plan.settings.spacingMm} mm, ${bridges} bridge${bridges === 1 ? '' : 's'}${manual > 0 ? ` (${manual} drawn by hand)` : ''}.`;
}
