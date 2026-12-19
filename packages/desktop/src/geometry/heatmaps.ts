import type { PrinterProfile } from '@nodestudio/shared';
import type { CompiledMesh } from './mesh.js';
import { featureFloor } from './process-rules.js';

export type HeatmapMode = 'off' | 'overhang' | 'walls';

const green: readonly [number, number, number] = [0.3, 0.72, 0.38];
const amber: readonly [number, number, number] = [0.89, 0.61, 0.23];
const red: readonly [number, number, number] = [0.86, 0.27, 0.27];

export interface FaceReport {
  overhangDeg: number;
  /** Distance through the solid. Null when the ray does not hit another face. */
  thicknessMm: number | null;
  thin: boolean;
}

export interface HeatmapLegend {
  title: string;
  detail: string;
}

function vertex(mesh: CompiledMesh, index: number): [number, number, number] {
  return [mesh.positions[index * 3] ?? 0, mesh.positions[index * 3 + 1] ?? 0, mesh.positions[index * 3 + 2] ?? 0];
}

function sub(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: [number, number, number], b: [number, number, number]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function unit(value: [number, number, number]): [number, number, number] | null {
  const length = Math.hypot(value[0], value[1], value[2]);
  if (length < 1e-9) return null;
  return [value[0] / length, value[1] / length, value[2] / length];
}

/** Degrees from vertical. Negative means the face points up. 90 is a flat underside. */
export function overhangDegrees(normal: [number, number, number]): number {
  const fromUp = Math.acos(Math.min(1, Math.max(-1, normal[2]))) * (180 / Math.PI);
  return fromUp - 90;
}

function thicknessLimitMm(profile: PrinterProfile, normal: [number, number, number]): number {
  const floor = featureFloor(profile);
  return Math.abs(normal[2]) >= 0.65 ? floor.minZMm : floor.minXyMm;
}

function rayHit(
  origin: [number, number, number],
  direction: [number, number, number],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
): number | null {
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

/** One report per triangle. Wall limits follow the active process and never read the nozzle on MSLA. */
export function faceReports(mesh: CompiledMesh, profile: PrinterProfile): FaceReport[] {
  const faces: Array<{
    a: [number, number, number];
    b: [number, number, number];
    c: [number, number, number];
    normal: [number, number, number];
    centroid: [number, number, number];
  }> = [];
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
      centroid: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
    });
  }
  return faces.map((face, index) => {
    const origin: [number, number, number] = [
      face.centroid[0] - face.normal[0] * 0.002,
      face.centroid[1] - face.normal[1] * 0.002,
      face.centroid[2] - face.normal[2] * 0.002,
    ];
    const direction: [number, number, number] = [-face.normal[0], -face.normal[1], -face.normal[2]];
    let nearest: number | null = null;
    for (let other = 0; other < faces.length; other += 1) {
      if (other === index) continue;
      const hit = faces[other];
      if (!hit) continue;
      const distance = rayHit(origin, direction, hit.a, hit.b, hit.c);
      if (distance === null) continue;
      const thickness = distance + 0.002;
      if (nearest === null || thickness < nearest) nearest = thickness;
    }
    const limit = thicknessLimitMm(profile, face.normal);
    return {
      overhangDeg: overhangDegrees(face.normal),
      thicknessMm: nearest,
      thin: nearest !== null && nearest < limit - 1e-4,
    };
  });
}

function paint(colors: Float32Array, index: number, rgb: readonly [number, number, number]): void {
  colors[index * 3] = rgb[0];
  colors[index * 3 + 1] = rgb[1];
  colors[index * 3 + 2] = rgb[2];
}

function worseOverhang(current: number, next: number): number {
  return next > current ? next : current;
}

/** RGB per vertex, in the mesh's own order. Green is safe, amber is marginal, red needs a change. */
export function meshHeatColors(mesh: CompiledMesh, mode: Exclude<HeatmapMode, 'off'>, profile: PrinterProfile): Float32Array {
  const colors = new Float32Array(mesh.positions.length);
  for (let vertexIndex = 0; vertexIndex < mesh.positions.length / 3; vertexIndex += 1) paint(colors, vertexIndex, green);
  const reports = faceReports(mesh, profile);
  const indices = mesh.indices;
  let reportIndex = 0;
  const worst = new Float32Array(mesh.positions.length / 3);
  worst.fill(mode === 'overhang' ? -90 : 0);
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = vertex(mesh, indices[triangle] ?? 0);
    const b = vertex(mesh, indices[triangle + 1] ?? 0);
    const c = vertex(mesh, indices[triangle + 2] ?? 0);
    if (!unit(cross(sub(b, a), sub(c, a)))) continue;
    const report = reports[reportIndex];
    reportIndex += 1;
    if (!report) continue;
    const corners = [indices[triangle] ?? 0, indices[triangle + 1] ?? 0, indices[triangle + 2] ?? 0];
    if (mode === 'overhang') {
      for (const corner of corners) {
        const next = worseOverhang(worst[corner] ?? -90, report.overhangDeg);
        worst[corner] = next;
      }
    } else if (report.thin) {
      for (const corner of corners) worst[corner] = 1;
    }
  }
  for (let vertexIndex = 0; vertexIndex < worst.length; vertexIndex += 1) {
    if (mode === 'walls') {
      paint(colors, vertexIndex, (worst[vertexIndex] ?? 0) > 0 ? red : green);
      continue;
    }
    const angle = worst[vertexIndex] ?? 0;
    if (angle > 70) paint(colors, vertexIndex, red);
    else if (angle > 45) paint(colors, vertexIndex, amber);
    else paint(colors, vertexIndex, green);
  }
  return colors;
}

export function heatmapLegend(mode: HeatmapMode, profile: PrinterProfile): HeatmapLegend | null {
  if (mode === 'off') return null;
  const floor = featureFloor(profile);
  if (mode === 'overhang') {
    return {
      title: 'Overhang',
      detail:
        profile.kinematics === 'MSLA'
          ? 'Green is printable. Amber is past 45° from vertical. Red is a flat underside. Resin has no nozzle; this is only the face angle.'
          : 'Green is printable. Amber is past 45° from vertical. Red is a flat underside.',
    };
  }
  if (profile.kinematics === 'MSLA') {
    return {
      title: 'Wall thickness',
      detail: `Red is thinner than the resin floor (${floor.minXyMm} mm from ${profile.xyResolutionMicrons} µm, ${floor.minZMm} mm layers). Resin has no nozzle.`,
    };
  }
  if (profile.kinematics === 'CNC') {
    return {
      title: 'Wall thickness',
      detail: `Red is thinner than the ${profile.toolDiameterMm} mm mill tool. This mill has no nozzle.`,
    };
  }
  if (profile.kinematics === 'LASER') {
    return {
      title: 'Wall thickness',
      detail: `Red is thinner than the ${floor.minXyMm} mm laser floor. This laser has no nozzle.`,
    };
  }
  return {
    title: 'Wall thickness',
    detail: `Red is thinner than ${floor.minXyMm} mm (2 × ${profile.nozzleDiameterMm} mm nozzle).`,
  };
}
