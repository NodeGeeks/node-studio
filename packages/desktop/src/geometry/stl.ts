import type { CompiledMesh, MeshBounds } from './mesh.js';

const stlByteLimit = 16 * 1024 * 1024;

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function boundsOf(positions: Float32Array): MeshBounds {
  const bounds: MeshBounds = {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
  };
  for (let index = 0; index < positions.length; index += 3) {
    const x = positions[index] ?? 0;
    const y = positions[index + 1] ?? 0;
    const z = positions[index + 2] ?? 0;
    bounds.min.x = Math.min(bounds.min.x, x);
    bounds.min.y = Math.min(bounds.min.y, y);
    bounds.min.z = Math.min(bounds.min.z, z);
    bounds.max.x = Math.max(bounds.max.x, x);
    bounds.max.y = Math.max(bounds.max.y, y);
    bounds.max.z = Math.max(bounds.max.z, z);
  }
  return bounds;
}

function signedVolume(positions: Float32Array, indices: Uint32Array): number {
  let volume = 0;
  for (let triangle = 0; triangle < indices.length; triangle += 3) {
    const a = indices[triangle] ?? 0;
    const b = indices[triangle + 1] ?? 0;
    const c = indices[triangle + 2] ?? 0;
    const ax = positions[a * 3] ?? 0;
    const ay = positions[a * 3 + 1] ?? 0;
    const az = positions[a * 3 + 2] ?? 0;
    const bx = positions[b * 3] ?? 0;
    const by = positions[b * 3 + 1] ?? 0;
    const bz = positions[b * 3 + 2] ?? 0;
    const cx = positions[c * 3] ?? 0;
    const cy = positions[c * 3 + 1] ?? 0;
    const cz = positions[c * 3 + 2] ?? 0;
    volume += ax * (by * cz - bz * cy) + bx * (cy * az - cz * ay) + cx * (ay * bz - az * by);
  }
  return volume / 6;
}

/** Center the mesh on the bed and sit its lowest point on Z = 0. */
export function seatOnBed(mesh: CompiledMesh): CompiledMesh {
  const bounds = mesh.bounds;
  const dx = -((bounds.min.x + bounds.max.x) / 2);
  const dy = -((bounds.min.y + bounds.max.y) / 2);
  const dz = -bounds.min.z;
  if (dx === 0 && dy === 0 && dz === 0) return mesh;
  const positions = new Float32Array(mesh.positions);
  for (let index = 0; index < positions.length; index += 3) {
    positions[index] = (positions[index] ?? 0) + dx;
    positions[index + 1] = (positions[index + 1] ?? 0) + dy;
    positions[index + 2] = (positions[index + 2] ?? 0) + dz;
  }
  return {
    positions,
    indices: mesh.indices,
    triangleCount: mesh.triangleCount,
    volumeMm3: mesh.volumeMm3,
    bounds: boundsOf(positions),
  };
}

function meshFromTriangles(positions: number[]): CompiledMesh {
  if (positions.length < 9 || positions.length % 9 !== 0) {
    throw new Error('STL did not contain a triangle mesh.');
  }
  const triangleCount = positions.length / 9;
  const packed = new Float32Array(positions);
  const indices = new Uint32Array(triangleCount * 3);
  for (let index = 0; index < indices.length; index += 1) indices[index] = index;
  const bounds = boundsOf(packed);
  return seatOnBed({
    positions: packed,
    indices,
    triangleCount,
    volumeMm3: Math.abs(signedVolume(packed, indices)),
    bounds,
  });
}

function parseAsciiStl(text: string): CompiledMesh {
  const positions: number[] = [];
  for (const match of text.matchAll(/vertex\s+([-+eE0-9.]+)\s+([-+eE0-9.]+)\s+([-+eE0-9.]+)/g)) {
    const x = Number(match[1]);
    const y = Number(match[2]);
    const z = Number(match[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error('STL vertex is not a number.');
    }
    positions.push(x, y, z);
  }
  return meshFromTriangles(positions);
}

function parseBinaryStl(bytes: Uint8Array): CompiledMesh {
  if (bytes.byteLength < 84) throw new Error('STL file is too small.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const triangles = view.getUint32(80, true);
  const expected = 84 + triangles * 50;
  if (triangles <= 0 || expected > bytes.byteLength) throw new Error('STL triangle count does not match the file.');
  const positions: number[] = [];
  let offset = 84;
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    offset += 12;
    for (let vertex = 0; vertex < 9; vertex += 1) {
      positions.push(view.getFloat32(offset, true));
      offset += 4;
    }
    offset += 2;
  }
  return meshFromTriangles(positions);
}

/** Read a binary or ASCII STL. The mesh is seated on the bed, centered in XY. */
export function stlToMesh(bytes: Uint8Array): CompiledMesh {
  if (bytes.byteLength === 0 || bytes.byteLength > stlByteLimit) {
    throw new Error('STL file is empty or larger than 16 MB.');
  }
  const head = new TextDecoder('utf8').decode(bytes.subarray(0, Math.min(bytes.byteLength, 80))).trimStart().toLowerCase();
  if (head.startsWith('solid') && !head.startsWith('solid ')) {
    // A binary header can contain the letters "solid" without being ASCII.
  }
  const preview = new TextDecoder('utf8', { fatal: false }).decode(bytes.subarray(0, Math.min(bytes.byteLength, 2048)));
  if (/^\s*solid\b/i.test(preview) && /facet\s+normal/i.test(preview)) return parseAsciiStl(new TextDecoder().decode(bytes));
  return parseBinaryStl(bytes);
}

export function meshFromStlBase64(value: string): CompiledMesh {
  return stlToMesh(base64ToBytes(value));
}
