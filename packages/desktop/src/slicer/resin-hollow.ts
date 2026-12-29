import { resinShellFloorMm, type PrinterProfile } from '@nodestudio/shared';
import type { LayerMask } from './layer-image.js';

export interface ResinHollowSettings {
  enabled: boolean;
  shellThicknessMm: number;
  drainHoleCount: number;
  drainHoleDiameterMm: number;
  latticeEnabled: boolean;
  latticeSpacingMm: number;
}

export function resinHollowFromProfile(profile: PrinterProfile): ResinHollowSettings {
  return {
    enabled: profile.resinHollowEnabled,
    shellThicknessMm: profile.resinShellThicknessMm,
    drainHoleCount: profile.resinDrainHoleCount,
    drainHoleDiameterMm: profile.resinDrainHoleDiameterMm,
    latticeEnabled: profile.resinLatticeEnabled,
    latticeSpacingMm: profile.resinLatticeSpacingMm,
  };
}

export function resinHollowNote(profile: PrinterProfile, layerHeightMm: number): string {
  if (!profile.resinHollowEnabled) return ' Hollow is off, so each layer fills the solid cross-section.';
  const floor = resinShellFloorMm(profile, layerHeightMm);
  const shell = Math.max(profile.resinShellThicknessMm, floor.minShellMm);
  const holes =
    profile.resinDrainHoleCount > 0
      ? ` ${profile.resinDrainHoleCount} drain ${profile.resinDrainHoleCount === 1 ? 'hole' : 'holes'} at ${profile.resinDrainHoleDiameterMm} mm.`
      : ' No drain holes.';
  const lattice = profile.resinLatticeEnabled
    ? ` A resin lattice fills the cavity at ${profile.resinLatticeSpacingMm} mm spacing.`
    : ' The cavity stays empty.';
  return ` Hollow shell ${shell} mm. Wall thickness uses the ${profile.xyResolutionMicrons} µm XY pixel and the ${layerHeightMm} mm layer, not a nozzle.${holes}${lattice}`;
}

/**
 * Hollow a stack of resin masks. The shell stays at the requested thickness,
 * floored to one XY pixel and one layer. Drain holes open the bottom wall.
 * The optional lattice is a resin strut grid inside the cavity, not an FDM
 * infill pattern.
 */
export function applyResinHollow(input: {
  masks: LayerMask[];
  zMm: number[];
  layerHeightMm: number;
  bed: { x: number; y: number };
  profile: PrinterProfile;
}): LayerMask[] {
  if (!input.profile.resinHollowEnabled || input.masks.length === 0) return input.masks;
  const first = input.masks[0];
  if (!first) return input.masks;
  const width = first.width;
  const height = first.height;
  const pixelMmX = Math.max(input.bed.x, 1e-6) / width;
  const pixelMmY = Math.max(input.bed.y, 1e-6) / height;
  const pixelMm = Math.min(pixelMmX, pixelMmY);
  const floor = resinShellFloorMm(input.profile, input.layerHeightMm);
  const shellMm = Math.max(input.profile.resinShellThicknessMm, floor.minShellMm, pixelMm, input.layerHeightMm);
  const occupied = input.masks.map((mask) => occupancyOf(mask));
  const zDistMm = zDistanceField(occupied, input.layerHeightMm);
  const holes = placeDrainHoles({
    occupied,
    width,
    height,
    bed: input.bed,
    count: input.profile.resinDrainHoleCount,
    diameterMm: Math.max(input.profile.resinDrainHoleDiameterMm, pixelMm * 2),
  });
  const holeRadiusPxX = input.profile.resinDrainHoleDiameterMm / 2 / pixelMmX;
  const holeRadiusPxY = input.profile.resinDrainHoleDiameterMm / 2 / pixelMmY;
  const strutMm = Math.max(pixelMm * 2, input.layerHeightMm * 2, 0.4);
  const spacingMm = Math.max(input.profile.resinLatticeSpacingMm, strutMm * 2);
  const bottomZ = input.zMm[0] ?? 0;
  const drainReachMm = shellMm + input.layerHeightMm;

  return input.masks.map((mask, layerIndex) => {
    const gray = new Uint8Array(mask.gray);
    const here = occupied[layerIndex];
    if (!here) return mask;
    const distPx = distanceToEmpty(here, width, height);
    const zMm = input.zMm[layerIndex] ?? bottomZ;
    let filledPixels = 0;
    for (let py = 0; py < height; py += 1) {
      for (let px = 0; px < width; px += 1) {
        const index = py * width + px;
        if (!here[index]) {
          gray[index] = 0;
          continue;
        }
        const xyMm = (distPx[index] ?? 0) * pixelMm;
        const verticalMm = zDistMm[layerIndex]?.[index] ?? input.layerHeightMm;
        const inShell = Math.min(xyMm, verticalMm) <= shellMm + 1e-6;
        const inHole =
          zMm - bottomZ <= drainReachMm + 1e-6 &&
          holes.some((hole) => {
            const dx = (px + 0.5 - hole.x) / Math.max(holeRadiusPxX, 0.5);
            const dy = (py + 0.5 - hole.y) / Math.max(holeRadiusPxY, 0.5);
            return dx * dx + dy * dy <= 1;
          });
        if (inHole) {
          gray[index] = 0;
          continue;
        }
        if (inShell) {
          if ((gray[index] ?? 0) > 0) filledPixels += 1;
          continue;
        }
        if (input.profile.resinLatticeEnabled && onLattice(px, py, zMm, width, height, input.bed, spacingMm, strutMm)) {
          gray[index] = 255;
          filledPixels += 1;
          continue;
        }
        gray[index] = 0;
      }
    }
    return { width, height, gray, filledPixels };
  });
}

function occupancyOf(mask: LayerMask): Uint8Array {
  const occupied = new Uint8Array(mask.gray.length);
  for (let index = 0; index < mask.gray.length; index += 1) {
    occupied[index] = (mask.gray[index] ?? 0) > 0 ? 1 : 0;
  }
  return occupied;
}

function distanceToEmpty(occupied: Uint8Array, width: number, height: number): Float32Array {
  const inf = 1e6;
  const dist = new Float32Array(occupied.length);
  for (let index = 0; index < occupied.length; index += 1) dist[index] = occupied[index] ? inf : 0;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : (dist[y * width + x] ?? 0));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!occupied[index]) continue;
      dist[index] = Math.min(
        dist[index] ?? inf,
        at(x - 1, y) + 1,
        at(x, y - 1) + 1,
        at(x - 1, y - 1) + Math.SQRT2,
        at(x + 1, y - 1) + Math.SQRT2,
      );
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const index = y * width + x;
      if (!occupied[index]) continue;
      dist[index] = Math.min(
        dist[index] ?? inf,
        at(x + 1, y) + 1,
        at(x, y + 1) + 1,
        at(x + 1, y + 1) + Math.SQRT2,
        at(x - 1, y + 1) + Math.SQRT2,
      );
    }
  }
  return dist;
}

function zDistanceField(occupied: Uint8Array[], layerHeightMm: number): Float32Array[] {
  const layers = occupied.length;
  const pixels = occupied[0]?.length ?? 0;
  const down = Array.from({ length: layers }, () => new Uint16Array(pixels));
  const up = Array.from({ length: layers }, () => new Uint16Array(pixels));
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    let run = 0;
    for (let layer = 0; layer < layers; layer += 1) {
      run = occupied[layer]?.[pixel] ? run + 1 : 0;
      down[layer]![pixel] = run;
    }
    run = 0;
    for (let layer = layers - 1; layer >= 0; layer -= 1) {
      run = occupied[layer]?.[pixel] ? run + 1 : 0;
      up[layer]![pixel] = run;
    }
  }
  return occupied.map((_, layer) => {
    const dist = new Float32Array(pixels);
    for (let pixel = 0; pixel < pixels; pixel += 1) {
      if (!occupied[layer]?.[pixel]) continue;
      dist[pixel] = Math.min(down[layer]?.[pixel] ?? 1, up[layer]?.[pixel] ?? 1) * layerHeightMm;
    }
    return dist;
  });
}

function placeDrainHoles(input: {
  occupied: Uint8Array[];
  width: number;
  height: number;
  bed: { x: number; y: number };
  count: number;
  diameterMm: number;
}): Array<{ x: number; y: number }> {
  if (input.count <= 0) return [];
  const bottom = input.occupied.find((layer) => layer.some((value) => value === 1));
  if (!bottom) return [];
  const radiusPx = Math.max(1, input.diameterMm / 2 / (Math.max(input.bed.x, 1e-6) / input.width));
  const candidates: Array<{ x: number; y: number }> = [];
  for (let py = 0; py < input.height; py += 1) {
    for (let px = 0; px < input.width; px += 1) {
      if (!bottom[py * input.width + px]) continue;
      if (!diskInside(bottom, input.width, input.height, px, py, radiusPx)) continue;
      candidates.push({ x: px + 0.5, y: py + 0.5 });
    }
  }
  if (candidates.length === 0) {
    for (let py = 0; py < input.height; py += 1) {
      for (let px = 0; px < input.width; px += 1) {
        if (bottom[py * input.width + px]) candidates.push({ x: px + 0.5, y: py + 0.5 });
      }
    }
  }
  if (candidates.length === 0) return [];
  const chosen: Array<{ x: number; y: number }> = [];
  let cx = 0;
  let cy = 0;
  for (const point of candidates) {
    cx += point.x;
    cy += point.y;
  }
  cx /= candidates.length;
  cy /= candidates.length;
  const first = nearest(candidates, cx, cy);
  if (first) chosen.push(first);
  while (chosen.length < input.count && chosen.length < candidates.length) {
    let best: { x: number; y: number } | null = null;
    let bestScore = -1;
    for (const point of candidates) {
      if (chosen.some((hole) => hole.x === point.x && hole.y === point.y)) continue;
      let nearestHole = Number.POSITIVE_INFINITY;
      for (const hole of chosen) nearestHole = Math.min(nearestHole, Math.hypot(point.x - hole.x, point.y - hole.y));
      if (nearestHole > bestScore) {
        bestScore = nearestHole;
        best = point;
      }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen;
}

function diskInside(
  occupied: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radiusPx: number,
): boolean {
  const radius = Math.max(1, Math.ceil(radiusPx));
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (dx * dx + dy * dy > radiusPx * radiusPx) continue;
      const x = cx + dx;
      const y = cy + dy;
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      if (!occupied[y * width + x]) return false;
    }
  }
  return true;
}

function nearest(points: Array<{ x: number; y: number }>, x: number, y: number): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const point of points) {
    const dist = Math.hypot(point.x - x, point.y - y);
    if (dist < bestDist) {
      bestDist = dist;
      best = point;
    }
  }
  return best;
}

function onLattice(
  px: number,
  py: number,
  zMm: number,
  width: number,
  height: number,
  bed: { x: number; y: number },
  spacingMm: number,
  strutMm: number,
): boolean {
  const worldX = ((px + 0.5) / width) * bed.x - bed.x / 2;
  const worldY = bed.y / 2 - ((py + 0.5) / height) * bed.y;
  const onX = onStrut(worldX, spacingMm, strutMm);
  const onY = onStrut(worldY, spacingMm, strutMm);
  const onZ = onStrut(zMm, spacingMm, strutMm);
  // A Z lattice plane carries the horizontal beams. Other layers keep only the vertical columns.
  return onZ ? onX || onY : onX && onY;
}

function onStrut(value: number, spacingMm: number, strutMm: number): boolean {
  const wrapped = ((value % spacingMm) + spacingMm) % spacingMm;
  return wrapped < strutMm || spacingMm - wrapped < strutMm * 0.25;
}
