import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  designChatRequestSchema,
  designChatStreamEventSchema,
  designGenerateRequestSchema,
  designGenerateResponseSchema,
  designJobPathSchema,
  designJobResponseSchema,
  nodeGraphSchema,
  printerProfileSchema,
} from './index.js';

const fdmProfile = {
  id: 'prusa-mk4',
  name: 'Prusa MK4',
  kinematics: 'FDM',
  buildVolumeMm: { x: 250, y: 210, z: 220 },
  nozzleDiameterMm: 0.4,
  minLayerHeightMm: 0.08,
  maxLayerHeightMm: 0.28,
  xyResolutionMicrons: 100,
  materialType: 'PLA',
  clearanceToleranceMm: 0.2,
};

const mslaProfile = {
  id: 'photon-mono',
  name: 'Photon Mono',
  kinematics: 'MSLA',
  buildVolumeMm: { x: 130, y: 80, z: 165 },
  nozzleDiameterMm: 0.05,
  minLayerHeightMm: 0.01,
  maxLayerHeightMm: 0.1,
  xyResolutionMicrons: 51,
  materialType: 'Standard Resin',
  clearanceToleranceMm: 0.15,
};

const bracketGraph = {
  nodes: [
    {
      id: 'base',
      type: 'BasePrimitive',
      primitive: { kind: 'box', widthMm: 40, depthMm: 20, heightMm: 8 },
    },
    {
      id: 'hole',
      type: 'BasePrimitive',
      primitive: { kind: 'cylinder', radiusMm: 2.5, heightMm: 10 },
    },
    { id: 'diff', type: 'Boolean', operation: 'difference' },
    { id: 'round', type: 'Fillet', radiusMm: 1 },
    {
      id: 'split',
      type: 'AutoSplitWithPins',
      maxSizeMm: { x: 220, y: 220, z: 250 },
      pinDiameterMm: 3,
      pinLengthMm: 6,
      pinClearanceMm: 0.2,
    },
    {
      id: 'width-limit',
      type: 'DimensionalConstraint',
      targetNodeId: 'base',
      axis: 'width',
      relation: 'max',
      valueMm: 220,
    },
    {
      id: 'boss',
      type: 'Extrude',
      profileNodeId: 'base',
      heightMm: 4,
    },
  ],
  edges: [
    { id: 'e1', source: 'base', target: 'diff', targetHandle: 'a' },
    { id: 'e2', source: 'hole', target: 'diff', targetHandle: 'b' },
    { id: 'e3', source: 'diff', target: 'round' },
    { id: 'e4', source: 'round', target: 'split' },
  ],
};

describe('printerProfileSchema', () => {
  it('accepts FDM and MSLA profiles', () => {
    assert.equal(printerProfileSchema.parse(fdmProfile).kinematics, 'FDM');
    assert.equal(printerProfileSchema.parse(mslaProfile).kinematics, 'MSLA');
  });

  it('rejects non-positive dimensions, inverted layers, and unknown fields', () => {
    assert.equal(
      printerProfileSchema.safeParse({
        ...fdmProfile,
        buildVolumeMm: { x: 0, y: 210, z: 220 },
      }).success,
      false,
    );
    assert.equal(
      printerProfileSchema.safeParse({
        ...fdmProfile,
        buildVolumeMm: { x: Number.POSITIVE_INFINITY, y: 210, z: 220 },
      }).success,
      false,
    );
    assert.equal(
      printerProfileSchema.safeParse({ ...fdmProfile, clearanceToleranceMm: 0 }).success,
      false,
    );
    const inverted = printerProfileSchema.safeParse({
      ...fdmProfile,
      minLayerHeightMm: 0.3,
      maxLayerHeightMm: 0.1,
    });
    assert.equal(inverted.success, false);
    if (!inverted.success) {
      assert.ok(inverted.error.issues.some((issue) => issue.path.includes('maxLayerHeightMm')));
    }
    assert.equal(
      printerProfileSchema.safeParse({ ...fdmProfile, maxLayerHeightMm: 0.6 }).success,
      false,
    );
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, kinematics: 'SLA' }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, extra: true }).success, false);
  });
});

describe('nodeGraphSchema', () => {
  it('accepts primitives, booleans, fillets, auto-splitters, and constraints', () => {
    const graph = nodeGraphSchema.parse(bracketGraph);
    assert.equal(graph.version, 1);
    assert.equal(graph.units, 'mm');
    const base = graph.nodes.find((node) => node.id === 'base');
    assert.ok(base && base.type === 'BasePrimitive');
    if (base?.type === 'BasePrimitive') {
      assert.deepEqual(base.positionMm, { x: 0, y: 0, z: 0 });
    }
  });

  it('accepts a pointed cone and rejects a self-intersecting torus', () => {
    assert.equal(
      nodeGraphSchema.safeParse({
        nodes: [
          {
            id: 'tip',
            type: 'BasePrimitive',
            primitive: { kind: 'cone', bottomRadiusMm: 4, topRadiusMm: 0, heightMm: 8 },
          },
        ],
        edges: [],
      }).success,
      true,
    );
    assert.equal(
      nodeGraphSchema.safeParse({
        nodes: [
          {
            id: 'ring',
            type: 'BasePrimitive',
            primitive: { kind: 'torus', majorRadiusMm: 5, tubeRadiusMm: 5 },
          },
        ],
        edges: [],
      }).success,
      false,
    );
  });

  it('rejects dangling edges, duplicate ids, and oversized pins', () => {
    assert.equal(
      nodeGraphSchema.safeParse({
        nodes: [{ id: 'base', type: 'BasePrimitive', primitive: { kind: 'sphere', radiusMm: 3 } }],
        edges: [{ id: 'e1', source: 'base', target: 'missing' }],
      }).success,
      false,
    );
    assert.equal(
      nodeGraphSchema.safeParse({
        nodes: [
          { id: 'base', type: 'BasePrimitive', primitive: { kind: 'sphere', radiusMm: 3 } },
          { id: 'base', type: 'Fillet', radiusMm: 0.5 },
        ],
        edges: [],
      }).success,
      false,
    );
    assert.equal(
      nodeGraphSchema.safeParse({
        nodes: [
          {
            id: 'split',
            type: 'AutoSplitWithPins',
            maxSizeMm: { x: 10, y: 10, z: 10 },
            pinDiameterMm: 10,
            pinLengthMm: 4,
            pinClearanceMm: 0,
          },
        ],
        edges: [],
      }).success,
      false,
    );
    assert.equal(
      nodeGraphSchema.safeParse({
        nodes: [
          { id: 'base', type: 'BasePrimitive', primitive: { kind: 'sphere', radiusMm: 3 } },
          {
            id: 'limit',
            type: 'DimensionalConstraint',
            targetNodeId: 'missing',
            axis: 'radius',
            relation: 'eq',
            valueMm: 3,
          },
        ],
        edges: [],
      }).success,
      false,
    );
  });
});

describe('design API contracts', () => {
  it('parses chat, generate, and job payloads', () => {
    assert.equal(
      designChatRequestSchema.safeParse({
        printerProfile: fdmProfile,
        messages: [{ role: 'user', content: 'A 40mm cable clip', imageKeys: ['references/u/sketch.png'] }],
      }).success,
      true,
    );
    assert.equal(
      designChatStreamEventSchema.safeParse({ type: 'token', text: 'Use a 1.2mm wall.' }).success,
      true,
    );
    assert.equal(
      designGenerateRequestSchema.safeParse({
        printerProfile: fdmProfile,
        prompt: 'Cable clip that snaps onto a 6mm frame',
      }).success,
      true,
    );

    const generated = designGenerateResponseSchema.parse({
      jobId: 'job-1',
      status: 'succeeded',
      nodeGraph: bracketGraph,
      asset: {
        key: 'artifacts/user/job-1/clip.stl',
        presignedUrl: 'https://assets.example.com/artifacts/user/job-1/clip.stl?X-Amz-Signature=abc',
        contentType: 'model/stl',
        filename: 'clip.stl',
        expiresInSeconds: 900,
      },
    });
    assert.equal(generated.asset?.presignedUrl?.startsWith('https://'), true);

    assert.equal(
      designGenerateResponseSchema.safeParse({ jobId: 'job-2', status: 'accepted' }).success,
      true,
    );
    assert.equal(
      designGenerateResponseSchema.safeParse({ jobId: 'job-3', status: 'succeeded' }).success,
      false,
    );
    assert.equal(
      designGenerateResponseSchema.safeParse({ jobId: 'job-4', status: 'failed' }).success,
      false,
    );

    assert.equal(designJobPathSchema.safeParse({ jobId: 'job-1' }).success, true);
    assert.equal(
      designJobResponseSchema.safeParse({
        jobId: 'job-1',
        status: 'running',
      }).success,
      true,
    );
    assert.equal(
      designJobResponseSchema.safeParse({
        jobId: 'job-1',
        status: 'failed',
        error: 'Generation exceeded the build volume and could not be split.',
      }).success,
      true,
    );
  });

  it('rejects an empty chat and a parent-segment object key', () => {
    assert.equal(
      designChatRequestSchema.safeParse({ printerProfile: fdmProfile, messages: [] }).success,
      false,
    );
    assert.equal(
      designGenerateRequestSchema.safeParse({
        printerProfile: fdmProfile,
        prompt: 'bracket',
        referenceImageKeys: ['references/../secret.png'],
      }).success,
      false,
    );
  });
});
