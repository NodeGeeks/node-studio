import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileNodeGraph } from '../src/geometry/compile-graph.js';
import { meshToStl } from '../src/geometry/mesh-files.js';
import { seatOnBed } from '../src/geometry/stl.js';
import { createCatalogModel, sampleKinds } from '../src/plate/samples.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'samples');

await mkdir(root, { recursive: true });
for (const kind of sampleKinds) {
  // Official 3DBenchy is a bundled CC0 STL. Do not overwrite it from the blocky graph.
  if (kind === 'benchy') continue;
  const model = createCatalogModel(kind, kind);
  const result = await compileNodeGraph(model.graph);
  if (!result.mesh) throw new Error(`${kind} did not compile`);
  const seated = seatOnBed(result.mesh);
  const bytes = meshToStl(seated);
  const path = join(root, `${kind}.stl`);
  await writeFile(path, bytes);
  console.log(path, bytes.byteLength, 'minZ', seated.bounds.min.z.toFixed(3));
}
