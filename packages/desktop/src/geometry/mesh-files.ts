import { strToU8, zipSync } from 'fflate';
import type { CompiledMesh } from './mesh.js';

function faceNormal(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): [number, number, number] {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const length = Math.hypot(nx, ny, nz);
  if (length < 1e-12) return [0, 0, 0];
  return [nx / length, ny / length, nz / length];
}

function vertex(mesh: CompiledMesh, index: number): [number, number, number] {
  const x = mesh.positions[index * 3];
  const y = mesh.positions[index * 3 + 1];
  const z = mesh.positions[index * 3 + 2];
  if (x === undefined || y === undefined || z === undefined) {
    throw new Error(`Mesh index ${index} is outside the position buffer.`);
  }
  return [x, y, z];
}

/** Binary STL, Z-up millimetres, one normal and three vertices per triangle. */
export function meshToStl(mesh: CompiledMesh): Uint8Array {
  if (mesh.indices.length % 3 !== 0) {
    throw new Error('Mesh indices are not a list of triangles.');
  }
  const triangles = mesh.indices.length / 3;
  const buffer = new ArrayBuffer(84 + triangles * 50);
  const view = new DataView(buffer);
  const header = 'NodeStudio binary STL';
  for (let i = 0; i < header.length; i += 1) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, triangles, true);
  let offset = 84;
  for (let triangle = 0; triangle < triangles; triangle += 1) {
    const i0 = mesh.indices[triangle * 3];
    const i1 = mesh.indices[triangle * 3 + 1];
    const i2 = mesh.indices[triangle * 3 + 2];
    if (i0 === undefined || i1 === undefined || i2 === undefined) {
      throw new Error('Mesh is missing a triangle index.');
    }
    const [ax, ay, az] = vertex(mesh, i0);
    const [bx, by, bz] = vertex(mesh, i1);
    const [cx, cy, cz] = vertex(mesh, i2);
    const [nx, ny, nz] = faceNormal(ax, ay, az, bx, by, bz, cx, cy, cz);
    const values = [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz];
    for (const value of values) {
      view.setFloat32(offset, value, true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

function formatCoord(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Math.round(value * 1e6) / 1e6);
}

/** Minimal 3MF package (millimetre model) around the same triangle mesh. */
export function meshTo3mf(mesh: CompiledMesh): Uint8Array {
  if (mesh.indices.length % 3 !== 0) {
    throw new Error('Mesh indices are not a list of triangles.');
  }
  const vertexCount = mesh.positions.length / 3;
  const vertices: string[] = [];
  for (let index = 0; index < vertexCount; index += 1) {
    const [x, y, z] = vertex(mesh, index);
    vertices.push(`<vertex x="${formatCoord(x)}" y="${formatCoord(y)}" z="${formatCoord(z)}"/>`);
  }
  const triangles: string[] = [];
  for (let index = 0; index < mesh.indices.length; index += 3) {
    const v1 = mesh.indices[index];
    const v2 = mesh.indices[index + 1];
    const v3 = mesh.indices[index + 2];
    triangles.push(`<triangle v1="${v1}" v2="${v2}" v3="${v3}"/>`);
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
  <resources>
    <object id="1" type="model">
      <mesh>
        <vertices>${vertices.join('')}</vertices>
        <triangles>${triangles.join('')}</triangles>
      </mesh>
    </object>
  </resources>
  <build><item objectid="1"/></build>
</model>
`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>
</Types>
`;
  const relationships = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>
`;
  return zipSync({
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(relationships),
    '3D/3dmodel.model': strToU8(model),
  });
}
