import { nodeGraphSchema, type NodeGraph } from '@nodestudio/shared';
import type { MeshBounds } from '../geometry/mesh';
import type { PlateModel } from './plate';

export const sampleKinds = ['sphere', 'pyramid', 'character', 'benchy'] as const;
export type SampleKind = (typeof sampleKinds)[number];

export const sampleCatalog: { kind: SampleKind; label: string; title: string }[] = [
  { kind: 'sphere', label: 'Sphere', title: 'Sphere' },
  { kind: 'pyramid', label: 'Pyramid', title: 'Stepped pyramid' },
  { kind: 'character', label: 'Character', title: 'Small D&D character' },
  { kind: 'benchy', label: '3DBenchy', title: 'Official 3DBenchy' },
];

const bounds = (x: number, y: number, z: number): MeshBounds => ({
  min: { x: -x / 2, y: -y / 2, z: 0 },
  max: { x: x / 2, y: y / 2, z },
});

/** Nominal footprints used to place a model before its mesh has compiled. */
export function catalogBounds(kind: SampleKind): MeshBounds {
  switch (kind) {
    case 'sphere':
      return bounds(20, 20, 20);
    case 'pyramid':
      return bounds(22, 22, 18);
    case 'character':
      return bounds(28, 14, 34);
    case 'benchy':
      return bounds(60, 31, 48);
  }
}

export function createCatalogModel(kind: SampleKind, id: string): PlateModel {
  switch (kind) {
    case 'sphere':
      return { id, name: 'Sphere', graph: sphereGraph(), offsetMm: { x: 0, y: 0 } };
    case 'pyramid':
      return { id, name: 'Pyramid', graph: pyramidGraph(), offsetMm: { x: 0, y: 0 } };
    case 'character':
      return { id, name: 'Hero', graph: characterGraph(), offsetMm: { x: 0, y: 0 } };
    case 'benchy':
      return { id, name: '3DBenchy', graph: benchyGraph(), offsetMm: { x: 0, y: 0 } };
  }
}

function graph(nodes: unknown[]): NodeGraph {
  return nodeGraphSchema.parse({ version: 1, units: 'mm', nodes, edges: [] });
}

function sphereGraph(): NodeGraph {
  return graph([
    {
      id: 'sphere',
      type: 'BasePrimitive',
      name: 'Sphere',
      primitive: { kind: 'sphere', radiusMm: 10 },
      positionMm: { x: 0, y: 0, z: 10 },
    },
  ]);
}

/** Square stepped pyramid. The schema has no hull, so stacked boxes form the taper. */
function pyramidGraph(): NodeGraph {
  const steps = 7;
  const base = 22;
  const height = 18;
  const stepHeight = height / steps;
  const nodes: unknown[] = [];
  for (let index = 0; index < steps; index += 1) {
    const size = Math.max(1.5, base * (1 - (index / (steps - 1)) * 0.9));
    const course = stepHeight + 0.05;
    nodes.push({
      id: `step-${index}`,
      type: 'BasePrimitive',
      name: index === steps - 1 ? 'Apex' : `Course ${index + 1}`,
      primitive: { kind: 'box', widthMm: size, depthMm: size, heightMm: course },
      positionMm: { x: 0, y: 0, z: course / 2 + index * stepHeight },
    });
  }
  return graph(nodes);
}

/** A small humanoid: head, torso, limbs, hat, and a staff. Separate solids are unioned by the compiler. */
function characterGraph(): NodeGraph {
  return graph([
    {
      id: 'leg-left',
      type: 'BasePrimitive',
      name: 'Left leg',
      primitive: { kind: 'cylinder', radiusMm: 1.45, heightMm: 11 },
      positionMm: { x: -2.15, y: 0, z: 5.5 },
    },
    {
      id: 'leg-right',
      type: 'BasePrimitive',
      name: 'Right leg',
      primitive: { kind: 'cylinder', radiusMm: 1.45, heightMm: 11 },
      positionMm: { x: 2.15, y: 0, z: 5.5 },
    },
    {
      id: 'torso',
      type: 'BasePrimitive',
      name: 'Torso',
      primitive: { kind: 'box', widthMm: 7.4, depthMm: 4.2, heightMm: 9 },
      positionMm: { x: 0, y: 0, z: 14.6 },
    },
    {
      id: 'head',
      type: 'BasePrimitive',
      name: 'Head',
      primitive: { kind: 'sphere', radiusMm: 3.1 },
      positionMm: { x: 0, y: 0, z: 22.2 },
    },
    {
      id: 'hat',
      type: 'BasePrimitive',
      name: 'Hat',
      primitive: { kind: 'cone', bottomRadiusMm: 3.6, topRadiusMm: 0, heightMm: 6 },
      positionMm: { x: 0, y: 0, z: 26.4 },
    },
    {
      id: 'arm-left',
      type: 'BasePrimitive',
      name: 'Left arm',
      primitive: { kind: 'cylinder', radiusMm: 1.1, heightMm: 8 },
      positionMm: { x: -5.6, y: 0, z: 17.2 },
      rotationDeg: { x: 0, y: 90, z: 0 },
    },
    {
      id: 'arm-right',
      type: 'BasePrimitive',
      name: 'Right arm',
      primitive: { kind: 'cylinder', radiusMm: 1.1, heightMm: 8 },
      positionMm: { x: 5.6, y: 0, z: 17.2 },
      rotationDeg: { x: 0, y: 90, z: 0 },
    },
    {
      id: 'staff',
      type: 'BasePrimitive',
      name: 'Staff',
      primitive: { kind: 'cylinder', radiusMm: 0.55, heightMm: 24 },
      positionMm: { x: 8.4, y: 0.4, z: 12 },
    },
    {
      id: 'cloak',
      type: 'BasePrimitive',
      name: 'Cloak',
      primitive: { kind: 'box', widthMm: 8, depthMm: 0.8, heightMm: 12 },
      positionMm: { x: 0, y: -2.5, z: 13.5 },
    },
  ]);
}

/**
 * Procedural stand-in graph for the 3DBenchy catalog kind: hull, pointed bow, cabin, roof, and chimney.
 * The bundled sample STL is the official classic 3DBenchy, not this graph.
 */
function benchyGraph(): NodeGraph {
  return nodeGraphSchema.parse({
    version: 1,
    units: 'mm',
    nodes: [
      {
        id: 'hull',
        type: 'BasePrimitive',
        name: 'Hull',
        primitive: { kind: 'box', widthMm: 36, depthMm: 16, heightMm: 8 },
        positionMm: { x: 0, y: 0, z: 4 },
      },
      {
        id: 'bow',
        type: 'BasePrimitive',
        name: 'Bow',
        primitive: { kind: 'cone', bottomRadiusMm: 8, topRadiusMm: 0, heightMm: 16 },
        positionMm: { x: -22, y: 0, z: 8 },
        rotationDeg: { x: 0, y: 90, z: 0 },
      },
      {
        id: 'cabin',
        type: 'BasePrimitive',
        name: 'Cabin',
        primitive: { kind: 'box', widthMm: 14, depthMm: 11, heightMm: 8 },
        positionMm: { x: 4, y: 0, z: 12 },
      },
      {
        id: 'window',
        type: 'BasePrimitive',
        name: 'Window',
        primitive: { kind: 'box', widthMm: 5, depthMm: 14, heightMm: 3.2 },
        positionMm: { x: 4, y: 0, z: 12.4 },
      },
      {
        id: 'cabin-shell',
        type: 'Boolean',
        name: 'Cabin shell',
        operation: 'difference',
      },
      {
        id: 'roof',
        type: 'BasePrimitive',
        name: 'Roof',
        primitive: { kind: 'box', widthMm: 16, depthMm: 13, heightMm: 2 },
        positionMm: { x: 4, y: 0, z: 17 },
      },
      {
        id: 'chimney',
        type: 'BasePrimitive',
        name: 'Chimney',
        primitive: { kind: 'cylinder', radiusMm: 1.7, heightMm: 7 },
        positionMm: { x: 8.5, y: 0, z: 20.2 },
      },
    ],
    edges: [
      { id: 'e-cabin', source: 'cabin', target: 'cabin-shell', targetHandle: 'a' },
      { id: 'e-window', source: 'window', target: 'cabin-shell', targetHandle: 'b' },
    ],
  });
}
