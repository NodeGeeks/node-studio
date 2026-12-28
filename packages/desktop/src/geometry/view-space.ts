/**
 * CAD millimetres are Z-up. Three.js is Y-up.
 * A -90° turn about X, (x, y, z) → (x, z, -y), keeps triangle winding.
 * Swapping Y and Z would mirror the mesh and hide the faces that should show.
 */
export function cadToThree(x: number, y: number, z: number): [number, number, number] {
  return [x, z, -y];
}

export function cadPositionsToThree(positions: Float32Array): Float32Array {
  const out = new Float32Array(positions.length);
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index] ?? 0;
    const y = positions[index + 1] ?? 0;
    const z = positions[index + 2] ?? 0;
    const mapped = cadToThree(x, y, z);
    out[index] = mapped[0];
    out[index + 1] = mapped[1];
    out[index + 2] = mapped[2];
  }
  return out;
}

/** CAD XY offset on the bed, as a Three.js XZ translation. */
export function cadOffsetToThree(offset: { x: number; y: number }): [number, number, number] {
  return [offset.x, 0, -offset.y];
}

/** Bed drag on the Three.js XZ plane, back to a CAD XY offset delta. */
export function threeBedDeltaToCad(dx: number, dz: number): { x: number; y: number } {
  return { x: dx, y: -dz };
}
