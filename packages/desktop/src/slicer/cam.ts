import type { PrinterProfile } from '@nodestudio/shared';
import type { CompiledMesh } from '../geometry/mesh.js';
import type { SliceLayer, SlicePlan, SlicePoint } from './slice-plan.js';

const maxGrid = 220;
const minCellMm = 0.4;

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

interface Occupancy {
  originX: number;
  originY: number;
  cellMm: number;
  cols: number;
  rows: number;
  filled: Uint8Array;
}

function vertex(mesh: CompiledMesh, index: number): { x: number; y: number } {
  return {
    x: mesh.positions[index * 3] ?? 0,
    y: mesh.positions[index * 3 + 1] ?? 0,
  };
}

function pointInTriangle(
  px: number,
  py: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
): boolean {
  const v0x = c.x - a.x;
  const v0y = c.y - a.y;
  const v1x = b.x - a.x;
  const v1y = b.y - a.y;
  const v2x = px - a.x;
  const v2y = py - a.y;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-12) return false;
  const u = (dot11 * dot02 - dot01 * dot12) / denom;
  const v = (dot00 * dot12 - dot01 * dot02) / denom;
  return u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6;
}

function cellIndex(grid: Occupancy, col: number, row: number): number {
  return row * grid.cols + col;
}

function occupied(grid: Occupancy, col: number, row: number): boolean {
  if (col < 0 || row < 0 || col >= grid.cols || row >= grid.rows) return false;
  return grid.filled[cellIndex(grid, col, row)] === 1;
}

function rasterize(mesh: CompiledMesh, cellMm: number): Occupancy {
  const pad = cellMm * 2;
  const minX = mesh.bounds.min.x - pad;
  const minY = mesh.bounds.min.y - pad;
  const maxX = mesh.bounds.max.x + pad;
  const maxY = mesh.bounds.max.y + pad;
  const spanX = Math.max(cellMm, maxX - minX);
  const spanY = Math.max(cellMm, maxY - minY);
  let cell = Math.max(minCellMm, cellMm);
  let cols = Math.max(1, Math.ceil(spanX / cell));
  let rows = Math.max(1, Math.ceil(spanY / cell));
  if (cols > maxGrid || rows > maxGrid) {
    cell = Math.max(spanX / maxGrid, spanY / maxGrid);
    cols = Math.max(1, Math.ceil(spanX / cell));
    rows = Math.max(1, Math.ceil(spanY / cell));
  }
  const filled = new Uint8Array(cols * rows);
  const grid: Occupancy = { originX: minX, originY: minY, cellMm: cell, cols, rows, filled };
  for (let triangle = 0; triangle < mesh.triangleCount; triangle += 1) {
    const ia = mesh.indices[triangle * 3] ?? 0;
    const ib = mesh.indices[triangle * 3 + 1] ?? 0;
    const ic = mesh.indices[triangle * 3 + 2] ?? 0;
    const a = vertex(mesh, ia);
    const b = vertex(mesh, ib);
    const c = vertex(mesh, ic);
    const tMinX = Math.min(a.x, b.x, c.x);
    const tMaxX = Math.max(a.x, b.x, c.x);
    const tMinY = Math.min(a.y, b.y, c.y);
    const tMaxY = Math.max(a.y, b.y, c.y);
    const col0 = Math.max(0, Math.floor((tMinX - minX) / cell));
    const col1 = Math.min(cols - 1, Math.floor((tMaxX - minX) / cell));
    const row0 = Math.max(0, Math.floor((tMinY - minY) / cell));
    const row1 = Math.min(rows - 1, Math.floor((tMaxY - minY) / cell));
    for (let row = row0; row <= row1; row += 1) {
      for (let col = col0; col <= col1; col += 1) {
        const px = minX + (col + 0.5) * cell;
        const py = minY + (row + 0.5) * cell;
        if (pointInTriangle(px, py, a, b, c)) filled[cellIndex(grid, col, row)] = 1;
      }
    }
  }
  return grid;
}

function dilate(grid: Occupancy, radiusMm: number): Occupancy {
  if (!(radiusMm > 0)) return grid;
  const steps = Math.max(1, Math.ceil(radiusMm / grid.cellMm));
  const filled = new Uint8Array(grid.filled.length);
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      if (!occupied(grid, col, row)) continue;
      for (let dy = -steps; dy <= steps; dy += 1) {
        for (let dx = -steps; dx <= steps; dx += 1) {
          if (dx * dx + dy * dy > steps * steps) continue;
          const nextCol = col + dx;
          const nextRow = row + dy;
          if (nextCol < 0 || nextRow < 0 || nextCol >= grid.cols || nextRow >= grid.rows) continue;
          filled[cellIndex(grid, nextCol, nextRow)] = 1;
        }
      }
    }
  }
  return { ...grid, filled };
}

function erode(grid: Occupancy, radiusMm: number): Occupancy {
  if (!(radiusMm > 0)) return grid;
  const steps = Math.max(1, Math.ceil(radiusMm / grid.cellMm));
  const filled = new Uint8Array(grid.filled.length);
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      if (!occupied(grid, col, row)) continue;
      let keep = true;
      for (let dy = -steps; dy <= steps && keep; dy += 1) {
        for (let dx = -steps; dx <= steps; dx += 1) {
          if (dx * dx + dy * dy > steps * steps) continue;
          if (!occupied(grid, col + dx, row + dy)) {
            keep = false;
            break;
          }
        }
      }
      if (keep) filled[cellIndex(grid, col, row)] = 1;
    }
  }
  return { ...grid, filled };
}

function cellCenter(grid: Occupancy, col: number, row: number): SlicePoint {
  return {
    x: roundMm(grid.originX + (col + 0.5) * grid.cellMm),
    y: roundMm(grid.originY + (row + 0.5) * grid.cellMm),
  };
}

function contourLoops(grid: Occupancy): SlicePoint[][] {
  const loops: SlicePoint[][] = [];
  const seen = new Uint8Array(grid.filled.length);
  const dirs: Array<[number, number]> = [
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
  ];
  for (let row = 0; row < grid.rows; row += 1) {
    for (let col = 0; col < grid.cols; col += 1) {
      if (!occupied(grid, col, row) || seen[cellIndex(grid, col, row)] === 1) continue;
      const border =
        !occupied(grid, col - 1, row) ||
        !occupied(grid, col + 1, row) ||
        !occupied(grid, col, row - 1) ||
        !occupied(grid, col, row + 1);
      if (!border) continue;
      const loop: SlicePoint[] = [];
      let cx = col;
      let cy = row;
      let dir = 0;
      for (let step = 0; step < grid.cols * grid.rows; step += 1) {
        seen[cellIndex(grid, cx, cy)] = 1;
        loop.push(cellCenter(grid, cx, cy));
        let found = false;
        for (let turn = 0; turn < 8; turn += 1) {
          const nextDir = (dir + 6 + turn) % 8;
          const delta = dirs[nextDir];
          if (!delta) continue;
          const nx = cx + delta[0];
          const ny = cy + delta[1];
          if (!occupied(grid, nx, ny)) continue;
          const nextBorder =
            !occupied(grid, nx - 1, ny) ||
            !occupied(grid, nx + 1, ny) ||
            !occupied(grid, nx, ny - 1) ||
            !occupied(grid, nx, ny + 1);
          if (!nextBorder) continue;
          cx = nx;
          cy = ny;
          dir = nextDir;
          found = true;
          break;
        }
        if (!found) break;
        if (cx === col && cy === row && loop.length > 2) break;
      }
      if (loop.length > 2) {
        const first = loop[0];
        if (first) loop.push({ ...first });
        loops.push(loop);
      }
    }
  }
  return loops;
}

function hatchLoops(grid: Occupancy, stepMm: number): SlicePoint[][] {
  const loops: SlicePoint[][] = [];
  const stride = Math.max(1, Math.round(stepMm / grid.cellMm));
  for (let row = 0; row < grid.rows; row += stride) {
    let start: number | null = null;
    for (let col = 0; col <= grid.cols; col += 1) {
      const on = col < grid.cols && occupied(grid, col, row);
      if (on && start === null) start = col;
      if ((!on || col === grid.cols) && start !== null) {
        const a = cellCenter(grid, start, row);
        const b = cellCenter(grid, col - 1, row);
        if (Math.hypot(b.x - a.x, b.y - a.y) > grid.cellMm * 0.4) loops.push([a, b]);
        start = null;
      }
    }
  }
  return loops;
}

function millDepths(profile: PrinterProfile, meshHeight: number): number[] {
  const depth = Math.min(profile.millDepthMm, Math.max(profile.stepdownMm, meshHeight), profile.buildVolumeMm.z);
  const step = Math.min(profile.stepdownMm, depth);
  const depths: number[] = [];
  for (let cut = step; cut < depth - 1e-6; cut += step) depths.push(roundMm(cut));
  depths.push(roundMm(depth));
  return depths;
}

export interface CamJob {
  plan: SlicePlan;
  gcode: string;
}

function millGcode(profile: PrinterProfile, layers: SliceLayer[]): string {
  const lines = [
    '; NodeStudio CNC mill',
    '; GRBL millimetres. Z0 is the top of the work. Export this file and run it on the mill.',
    '; NodeStudio does not send mill jobs over the network.',
    'G21',
    'G90',
    'G17',
    'G94',
    `G0 Z${profile.millSafeZMm.toFixed(3)}`,
    'M3 S10000',
  ];
  for (const layer of layers) {
    lines.push(`; pass ${layer.index + 1} depth ${Math.abs(layer.zMm).toFixed(3)} mm`);
    for (const loop of layer.loops) {
      const first = loop[0];
      if (!first) continue;
      lines.push(`G0 X${first.x.toFixed(3)} Y${first.y.toFixed(3)}`);
      lines.push(`G1 Z${(-Math.abs(layer.zMm)).toFixed(3)} F${Math.round(profile.millPlungeMmMin)}`);
      for (let index = 1; index < loop.length; index += 1) {
        const point = loop[index];
        if (!point) continue;
        lines.push(`G1 X${point.x.toFixed(3)} Y${point.y.toFixed(3)} F${Math.round(profile.millFeedMmMin)}`);
      }
      lines.push(`G0 Z${profile.millSafeZMm.toFixed(3)}`);
    }
  }
  lines.push('M5');
  lines.push('G0 Z' + profile.millSafeZMm.toFixed(3));
  lines.push('M2');
  return `${lines.join('\n')}\n`;
}

function laserGcode(profile: PrinterProfile, layers: SliceLayer[]): string {
  const spindle = profile.laserMode === 'cut' ? 'M3' : 'M4';
  const lines = [
    '; NodeStudio laser',
    '; GRBL laser mode. Power is the S value. Export this file and run it on the laser.',
    '; NodeStudio does not send laser jobs over the network.',
    'G21',
    'G90',
    'M5',
    `${spindle} S0`,
  ];
  for (const layer of layers) {
    lines.push(`; ${profile.laserMode} pass ${layer.index + 1}`);
    for (const loop of layer.loops) {
      const first = loop[0];
      if (!first) continue;
      lines.push(`G0 X${first.x.toFixed(3)} Y${first.y.toFixed(3)}`);
      lines.push(`${spindle} S${Math.round(profile.laserPowerS)}`);
      for (let index = 1; index < loop.length; index += 1) {
        const point = loop[index];
        if (!point) continue;
        lines.push(
          `G1 X${point.x.toFixed(3)} Y${point.y.toFixed(3)} S${Math.round(profile.laserPowerS)} F${Math.round(profile.laserSpeedMmMin)}`,
        );
      }
      lines.push('M5');
    }
  }
  lines.push('M5');
  lines.push('M2');
  return `${lines.join('\n')}\n`;
}

/**
 * Toolpath from the mesh on the plate.
 * CNC mills a 2.5D pocket and contour with the tool diameter, stepdown, and feed.
 * Laser engraves or cuts the silhouette with power and speed.
 */
export function planCamJob(mesh: CompiledMesh, profile: PrinterProfile): CamJob {
  if (profile.kinematics !== 'CNC' && profile.kinematics !== 'LASER') {
    throw new Error('CAM paths are for a CNC mill or a laser.');
  }
  const height = mesh.bounds.max.z - mesh.bounds.min.z;
  if (!(height > 0) || mesh.triangleCount === 0) {
    return {
      plan: {
        source: 'plan',
        kinematics: profile.kinematics,
        layerHeightMm: profile.kinematics === 'CNC' ? profile.stepdownMm : 0.2,
        layers: [],
        note: 'The mesh has no path to cut.',
      },
      gcode: '',
    };
  }
  const cell = profile.kinematics === 'CNC' ? Math.max(minCellMm, profile.toolDiameterMm / 4) : 0.5;
  const solid = rasterize(mesh, cell);
  const layers: SliceLayer[] = [];
  if (profile.kinematics === 'CNC') {
    const radius = profile.toolDiameterMm / 2;
    const pocket = erode(solid, radius);
    const contour = dilate(solid, radius);
    const hatch = hatchLoops(pocket, Math.max(profile.toolDiameterMm * 0.45, solid.cellMm));
    const outline = contourLoops(contour);
    const depths = millDepths(profile, height);
    const drawZ = roundMm(Math.max(0.2, mesh.bounds.max.z + 0.25));
    depths.forEach((depth, index) => {
      const loops = [...hatch.map((loop) => loop.map((point) => ({ ...point }))), ...outline.map((loop) => loop.map((point) => ({ ...point })))];
      layers.push({
        index,
        zMm: drawZ,
        loops,
      });
    });
    const plan: SlicePlan = {
      source: 'plan',
      kinematics: 'CNC',
      layerHeightMm: profile.stepdownMm,
      layers,
      note: `CNC 2.5D path. Tool ${profile.toolDiameterMm} mm, stepdown ${profile.stepdownMm} mm, feed ${profile.millFeedMmMin} mm/min. Export the GRBL file and run it on the mill. NodeStudio does not send mill jobs over the network.`,
    };
    return { plan, gcode: millGcode(profile, layers.map((layer, index) => ({ ...layer, zMm: depths[index] ?? profile.stepdownMm }))) };
  }

  const loops =
    profile.laserMode === 'cut'
      ? contourLoops(solid)
      : [...hatchLoops(solid, Math.max(0.6, solid.cellMm)), ...contourLoops(solid)];
  const drawZ = roundMm(Math.max(0.2, mesh.bounds.max.z + 0.25));
  for (let pass = 0; pass < profile.laserPasses; pass += 1) {
    layers.push({
      index: pass,
      zMm: drawZ,
      loops: loops.map((loop) => loop.map((point) => ({ ...point }))),
    });
  }
  const plan: SlicePlan = {
    source: 'plan',
    kinematics: 'LASER',
    layerHeightMm: 0.2,
    layers,
    note: `Laser ${profile.laserMode} path. Power S${Math.round(profile.laserPowerS)}, speed ${profile.laserSpeedMmMin} mm/min. Export the GRBL laser file and run it on the engraver. NodeStudio does not send laser jobs over the network.`,
  };
  return { plan, gcode: laserGcode(profile, layers) };
}
