import benchyUrl from '../../samples/benchy.stl?url';
import characterUrl from '../../samples/character.stl?url';
import pyramidUrl from '../../samples/pyramid.stl?url';
import sphereUrl from '../../samples/sphere.stl?url';
import type { SampleKind } from './samples';

/** Bundled STL samples. The files live in packages/desktop/samples. */
export const sampleStlCatalog: { kind: SampleKind; label: string; title: string; url: string }[] = [
  { kind: 'sphere', label: 'Sphere', title: 'Sphere', url: sphereUrl },
  { kind: 'pyramid', label: 'Pyramid', title: 'Stepped pyramid', url: pyramidUrl },
  { kind: 'character', label: 'Character', title: 'Small D&D character', url: characterUrl },
  { kind: 'benchy', label: '3DBenchy', title: 'Official 3DBenchy', url: benchyUrl },
];
