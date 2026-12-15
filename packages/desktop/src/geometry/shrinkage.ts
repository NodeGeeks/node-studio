import { shrinkageCompensation } from '@nodestudio/shared';
import type { CompiledMesh } from './mesh.js';

function scaleVec(value: { x: number; y: number; z: number }, factor: number): { x: number; y: number; z: number } {
  return { x: value.x * factor, y: value.y * factor, z: value.z * factor };
}

/**
 * Grow a compiled mesh about the bed origin so the printed part matches the design
 * after the material shrinks. 0 percent returns the same mesh. Clearance is not applied.
 */
export function compensateShrinkage(mesh: CompiledMesh, percent: number): CompiledMesh {
  const factor = shrinkageCompensation(percent);
  if (factor === 1) return mesh;
  const positions = new Float32Array(mesh.positions.length);
  for (let index = 0; index < mesh.positions.length; index += 1) {
    positions[index] = (mesh.positions[index] ?? 0) * factor;
  }
  const volumeFactor = factor * factor * factor;
  return {
    positions,
    indices: mesh.indices,
    triangleCount: mesh.triangleCount,
    volumeMm3: mesh.volumeMm3 * volumeFactor,
    bounds: {
      min: scaleVec(mesh.bounds.min, factor),
      max: scaleVec(mesh.bounds.max, factor),
    },
  };
}

/** Note shown with a slice when the mesh was grown. Empty when shrinkage is 0. */
export function shrinkageSliceNote(percent: number): string {
  if (!(percent > 0)) return '';
  const factor = shrinkageCompensation(percent);
  return `Material shrinkage ${percent}% grows this slice and export by ${factor.toFixed(3)}×.`;
}
