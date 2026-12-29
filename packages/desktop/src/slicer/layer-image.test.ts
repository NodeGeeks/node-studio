import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CompiledMesh } from '../geometry/mesh.js';
import { rasterizeLayer, rasterizeMask } from './layer-image.js';

function boxMesh(): CompiledMesh {
  const positions = new Float32Array([
    -5, -5, 0, 5, -5, 0, 5, 5, 0, -5, 5, 0, -5, -5, 10, 5, -5, 10, 5, 5, 10, -5, 5, 10,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 6, 2, 3, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5,
  ]);
  return {
    positions,
    indices,
    triangleCount: indices.length / 3,
    volumeMm3: 1000,
    bounds: { min: { x: -5, y: -5, z: 0 }, max: { x: 5, y: 5, z: 10 } },
  };
}

function pixel(bitmap: { width: number; rgba: Uint8ClampedArray }, x: number, y: number): number {
  return bitmap.rgba[(y * bitmap.width + x) * 4] ?? 0;
}

describe('layer image', () => {
  it('fills the inside of a box layer and leaves the rest of the bed empty', () => {
    const bitmap = rasterizeLayer({
      mesh: boxMesh(),
      zMm: 5,
      bed: { x: 40, y: 40 },
      color: { r: 227, g: 155, b: 58 },
      longEdge: 80,
    });
    const center = pixel(bitmap, Math.floor(bitmap.width / 2), Math.floor(bitmap.height / 2));
    const corner = pixel(bitmap, 2, 2);
    assert.equal(center, 227);
    assert.notEqual(corner, 227);
    assert.ok(bitmap.filledPixels > 20);
  });

  it('paints a light bed when that color is requested', () => {
    const bitmap = rasterizeLayer({
      mesh: boxMesh(),
      zMm: 5,
      bed: { x: 40, y: 40 },
      color: { r: 227, g: 155, b: 58 },
      longEdge: 80,
      bedColor: { r: 236, g: 228, b: 216 },
      bedStroke: { r: 140, g: 120, b: 90 },
    });
    const corner = pixel(bitmap, 2, 2);
    assert.equal(corner, 236);
  });

  it('shows a smaller picture near the top of a taper than at the base', () => {
    const positions = new Float32Array([0, 0, 0, 20, 0, 0, 0, 20, 0, 10, 10, 20]);
    const indices = new Uint32Array([0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3]);
    const mesh: CompiledMesh = {
      positions,
      indices,
      triangleCount: 4,
      volumeMm3: 1,
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 20 } },
    };
    const bed = { x: 40, y: 40 };
    const color = { r: 122, g: 215, b: 226 };
    const base = rasterizeLayer({ mesh, zMm: 2, bed, color, longEdge: 80 });
    const top = rasterizeLayer({ mesh, zMm: 16, bed, color, longEdge: 80 });
    assert.ok(base.filledPixels > top.filledPixels);
    assert.ok(top.filledPixels > 0);
  });

  it('keeps Off binary and makes Smooth, Sharpen, and Contrast different edges', () => {
    const positions = new Float32Array([0, 0, 0, 20, 0, 0, 0, 20, 0, 10, 10, 20]);
    const indices = new Uint32Array([0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3]);
    const mesh: CompiledMesh = {
      positions,
      indices,
      triangleCount: 4,
      volumeMm3: 1,
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 20 } },
    };
    const bed = { x: 40, y: 40 };
    const masks = (['off', 'smooth', 'sharpen', 'contrast'] as const).map((antiAliasing) =>
      rasterizeMask({ mesh, zMm: 8, bed, antiAliasing, longEdge: 64 }),
    );
    const [off, smooth, sharpen, contrast] = masks;
    assert.ok(off && smooth && sharpen && contrast);
    assert.ok(off.gray.every((pixel) => pixel === 0 || pixel === 255));
    assert.ok(smooth.gray.some((pixel) => pixel > 0 && pixel < 255));
    assert.ok(sharpen.gray.some((pixel, index) => pixel !== smooth.gray[index]));
    assert.ok(contrast.gray.some((pixel, index) => pixel !== smooth.gray[index]));
    assert.ok(off.filledPixels > 0);
  });
});
