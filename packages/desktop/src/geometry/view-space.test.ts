import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cadOffsetToThree, cadPositionsToThree, cadToThree, threeBedDeltaToCad } from './view-space.js';

function faceNormal(
  positions: Float32Array,
  ia: number,
  ib: number,
  ic: number,
): [number, number, number] {
  const ax = positions[ia * 3] ?? 0;
  const ay = positions[ia * 3 + 1] ?? 0;
  const az = positions[ia * 3 + 2] ?? 0;
  const bx = positions[ib * 3] ?? 0;
  const by = positions[ib * 3 + 1] ?? 0;
  const bz = positions[ib * 3 + 2] ?? 0;
  const cx = positions[ic * 3] ?? 0;
  const cy = positions[ic * 3 + 1] ?? 0;
  const cz = positions[ic * 3 + 2] ?? 0;
  const e1: [number, number, number] = [bx - ax, by - ay, bz - az];
  const e2: [number, number, number] = [cx - ax, cy - ay, cz - az];
  return [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
}

describe('cad to Three.js view space', () => {
  it('turns Z-up into Y-up without mirroring', () => {
    assert.deepEqual(cadToThree(2, 3, 5), [2, 5, -3]);
    assert.deepEqual(cadOffsetToThree({ x: 4, y: 7 }), [4, 0, -7]);
    assert.deepEqual(threeBedDeltaToCad(4, -7), { x: 4, y: 7 });
  });

  it('keeps a CAD top face pointing up after the Y-up turn', () => {
    const cad = new Float32Array([0, 0, 6, 10, 0, 6, 0, 8, 6]);
    const cadNormal = faceNormal(cad, 0, 1, 2);
    assert.ok(cadNormal[2] > 0);

    const three = cadPositionsToThree(cad);
    const threeNormal = faceNormal(three, 0, 1, 2);
    assert.ok(threeNormal[1] > 0, `Y-up top normal ${threeNormal.join(',')}`);

    const swapped = new Float32Array([0, 6, 0, 10, 6, 0, 0, 6, 8]);
    const swappedNormal = faceNormal(swapped, 0, 1, 2);
    assert.ok(swappedNormal[1] < 0);
  });
});
