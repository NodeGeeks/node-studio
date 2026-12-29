import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  designChatRequestSchema,
  designChatStreamEventSchema,
  designGenerateRequestSchema,
  designGenerateResponseSchema,
  saveProjectRequestSchema,
  designJobPathSchema,
  designJobResponseSchema,
  loadProjectResponseSchema,
  nodeGraphSchema,
  printerProfileSchema,
  antiAliasingLabel,
  infillPatternLabel,
  isCamKinematics,
  isPrinterKinematics,
  resinLayerExposureS,
  resinLayerRole,
  resinShellFloorMm,
  shrinkageCompensation,
  slicerInfillDensity,
  slicerInfillPattern,
  visiblePrintSettings,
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

  it('fills a belt and lead-screw default when axes are omitted', () => {
    const profile = printerProfileSchema.parse(fdmProfile);
    assert.deepEqual(profile.axes, {
      x: { motion: 'belt' },
      y: { motion: 'belt' },
      z: { motion: 'leadScrew', pitchMm: 8 },
    });
    assert.equal(profile.printSpeedMmS, 60);
    assert.equal(profile.hotendTempC, 210);
    assert.equal(profile.bedTempC, 60);
    assert.equal(profile.exposureTimeS, 3);
    assert.equal(profile.burnInLayerCount, 5);
    assert.equal(profile.burnInExposureTimeS, 30);
    assert.equal(profile.transitionLayerCount, 6);
    assert.equal(profile.liftHeightMm, 6);
    assert.equal(profile.liftSpeedMmS, 2);
    assert.equal(profile.antiAliasing, 'off');
    assert.equal(profile.resinHollowEnabled, false);
    assert.equal(profile.resinShellThicknessMm, 2);
    assert.equal(profile.resinDrainHoleCount, 0);
    assert.equal(profile.resinDrainHoleDiameterMm, 3);
    assert.equal(profile.resinLatticeEnabled, false);
    assert.equal(profile.resinLatticeSpacingMm, 4);
    assert.equal(profile.infillDensityPercent, 15);
    assert.equal(profile.infillPattern, 'grid');
    assert.equal(profile.infillCustomPattern, '');
    assert.equal(profile.materialShrinkagePercent, 0);
    assert.equal(profile.clearanceToleranceMm, 0.2);
    assert.equal(profile.toolDiameterMm, 3.175);
    assert.equal(profile.stepdownMm, 1);
    assert.equal(profile.millFeedMmMin, 800);
    assert.equal(profile.laserPowerS, 800);
    assert.equal(profile.laserMode, 'engrave');
    assert.equal(profile.laserPasses, 1);
  });

  it('accepts CNC mill and laser profiles without treating them as printers', () => {
    const mill = printerProfileSchema.parse({
      ...fdmProfile,
      id: 'shop-mill',
      name: 'Shop mill',
      kinematics: 'CNC',
      buildVolumeMm: { x: 300, y: 180, z: 45 },
      toolDiameterMm: 3.175,
      stepdownMm: 1.5,
      millFeedMmMin: 900,
    });
    const laser = printerProfileSchema.parse({
      ...fdmProfile,
      id: 'shop-laser',
      name: 'Shop laser',
      kinematics: 'LASER',
      buildVolumeMm: { x: 400, y: 400, z: 40 },
      laserPowerS: 700,
      laserSpeedMmMin: 1500,
      laserMode: 'cut',
      laserPasses: 2,
    });
    assert.equal(mill.kinematics, 'CNC');
    assert.equal(mill.toolDiameterMm, 3.175);
    assert.equal(mill.stepdownMm, 1.5);
    assert.equal(laser.kinematics, 'LASER');
    assert.equal(laser.laserMode, 'cut');
    assert.equal(laser.laserPasses, 2);
    assert.equal(isPrinterKinematics('FDM'), true);
    assert.equal(isPrinterKinematics('MSLA'), true);
    assert.equal(isCamKinematics('CNC'), true);
    assert.equal(isCamKinematics('LASER'), true);
    assert.equal(isPrinterKinematics('CNC'), false);
    assert.deepEqual(visiblePrintSettings('CNC'), {
      speed: false,
      hotend: false,
      bed: false,
      exposure: false,
      burnIn: false,
      transition: false,
      lift: false,
      antiAliasing: false,
      infill: false,
    });
    assert.deepEqual(visiblePrintSettings('LASER'), visiblePrintSettings('CNC'));
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, laserMode: 'score' }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, toolDiameterMm: 0 }).success, false);
  });

  it('accepts material shrinkage on FDM and MSLA without changing clearance', () => {
    assert.equal(shrinkageCompensation(0), 1);
    assert.equal(shrinkageCompensation(2), 1 / 0.98);
    assert.equal(shrinkageCompensation(20), 1.25);
    const fdm = printerProfileSchema.parse({ ...fdmProfile, materialShrinkagePercent: 0.6 });
    const resin = printerProfileSchema.parse({ ...mslaProfile, materialShrinkagePercent: 1.5 });
    assert.equal(fdm.materialShrinkagePercent, 0.6);
    assert.equal(fdm.clearanceToleranceMm, 0.2);
    assert.equal(resin.materialShrinkagePercent, 1.5);
    assert.equal(resin.clearanceToleranceMm, 0.15);
    assert.equal(resin.kinematics, 'MSLA');
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, materialShrinkagePercent: -0.1 }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...mslaProfile, materialShrinkagePercent: 21 }).success, false);
  });

  it('shows heat on FDM and resin exposure, lift, and anti-aliasing on MSLA', () => {
    assert.deepEqual(visiblePrintSettings('FDM'), {
      speed: true,
      hotend: true,
      bed: true,
      exposure: false,
      burnIn: false,
      transition: false,
      lift: false,
      antiAliasing: false,
      infill: true,
    });
    assert.deepEqual(visiblePrintSettings('MSLA'), {
      speed: false,
      hotend: false,
      bed: false,
      exposure: true,
      burnIn: true,
      transition: true,
      lift: true,
      antiAliasing: true,
      infill: false,
    });
    const resin = printerProfileSchema.parse(mslaProfile);
    assert.equal(resinLayerRole(resin, 0), 'burn-in');
    assert.equal(resinLayerRole(resin, 4), 'burn-in');
    assert.equal(resinLayerRole(resin, 5), 'transition');
    assert.equal(resinLayerRole(resin, 10), 'transition');
    assert.equal(resinLayerRole(resin, 11), 'normal');
    assert.equal(resinLayerExposureS(resin, 0), 30);
    assert.equal(resinLayerExposureS(resin, 11), 3);
    assert.ok(resinLayerExposureS(resin, 5) < 30 && resinLayerExposureS(resin, 5) > 3);
    assert.equal(antiAliasingLabel('smooth'), 'Smooth');
    assert.equal(antiAliasingLabel('sharpen'), 'Sharpen');
    assert.equal(antiAliasingLabel('contrast'), 'Contrast');
    assert.equal(printerProfileSchema.safeParse({ ...mslaProfile, antiAliasing: 'blur' }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...mslaProfile, burnInLayerCount: 1.5 }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...mslaProfile, liftHeightMm: -1 }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...mslaProfile, resinShellThicknessMm: 0 }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...mslaProfile, resinDrainHoleCount: 1.5 }).success, false);
    const floor = resinShellFloorMm({ xyResolutionMicrons: 35 }, 0.05);
    assert.equal(floor.minXyMm, 0.035);
    assert.equal(floor.minZMm, 0.05);
    assert.equal(floor.minShellMm, 0.05);
    assert.equal(infillPatternLabel('triHexagon'), 'Tri-Hexagon');
    assert.equal(infillPatternLabel('cross3d'), 'Cross 3D');
    assert.equal(slicerInfillDensity(15), '15%');
    assert.equal(slicerInfillPattern('orca', { infillPattern: 'gyroid', infillCustomPattern: '' }), 'gyroid');
    assert.equal(slicerInfillPattern('orca', { infillPattern: 'quarterCubic', infillCustomPattern: '' }), 'quartercubic');
    assert.equal(slicerInfillPattern('prusa', { infillPattern: 'triangle', infillCustomPattern: '' }), 'triangles');
    assert.equal(
      slicerInfillPattern('orca', { infillPattern: 'custom', infillCustomPattern: 'lightning' }),
      'lightning',
    );
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, infillDensityPercent: 101 }).success, false);
    assert.equal(printerProfileSchema.safeParse({ ...fdmProfile, infillPattern: 'honeycomb' }).success, false);
    const matched = printerProfileSchema.parse({
      ...mslaProfile,
      burnInLayerCount: 1,
      burnInExposureTimeS: 10,
      transitionLayerCount: 3,
      exposureTimeS: 1,
    });
    assert.equal(resinLayerExposureS(matched, 0), 10);
    assert.equal(resinLayerExposureS(matched, 1), 7.75);
    assert.equal(resinLayerExposureS(matched, 2), 5.5);
    assert.equal(resinLayerExposureS(matched, 3), 3.25);
    assert.equal(resinLayerExposureS(matched, 4), 1);
  });

  it('accepts a 1500 mm Z and a ball screw on the gantry', () => {
    const tall = printerProfileSchema.parse({
      ...fdmProfile,
      id: 'tall-gantry',
      name: 'Tall gantry',
      buildVolumeMm: { x: 600, y: 600, z: 1500 },
      nozzleDiameterMm: 0.6,
      maxLayerHeightMm: 0.4,
      axes: {
        x: { motion: 'ballScrew', pitchMm: 20 },
        y: { motion: 'belt' },
        z: { motion: 'ballScrew', pitchMm: 10 },
      },
    });
    assert.equal(tall.buildVolumeMm.z, 1500);
    assert.equal(tall.axes.x.motion, 'ballScrew');
    assert.equal(tall.axes.x.pitchMm, 20);
    assert.equal(tall.axes.y.motion, 'belt');
    assert.equal(tall.axes.y.pitchMm, undefined);
    assert.equal(tall.axes.z.pitchMm, 10);
    assert.equal(tall.materialShrinkagePercent, 0);
    const withShrink = printerProfileSchema.parse({
      ...tall,
      materialShrinkagePercent: 1.5,
    });
    assert.equal(withShrink.buildVolumeMm.z, 1500);
    assert.equal(withShrink.axes.x.motion, 'ballScrew');
    assert.equal(withShrink.axes.x.pitchMm, 20);
    assert.equal(withShrink.axes.y.motion, 'belt');
    assert.equal(withShrink.axes.y.pitchMm, undefined);
    assert.equal(withShrink.axes.z.motion, 'ballScrew');
    assert.equal(withShrink.axes.z.pitchMm, 10);
    assert.equal(withShrink.clearanceToleranceMm, tall.clearanceToleranceMm);
    assert.equal(withShrink.materialShrinkagePercent, 1.5);
  });

  it('requires pitch on screws and rejects pitch on a belt', () => {
    assert.equal(
      printerProfileSchema.safeParse({
        ...fdmProfile,
        axes: {
          x: { motion: 'ballScrew' },
          y: { motion: 'belt' },
          z: { motion: 'leadScrew', pitchMm: 8 },
        },
      }).success,
      false,
    );
    assert.equal(
      printerProfileSchema.safeParse({
        ...fdmProfile,
        axes: {
          x: { motion: 'belt', pitchMm: 2 },
          y: { motion: 'belt' },
          z: { motion: 'leadScrew', pitchMm: 8 },
        },
      }).success,
      false,
    );
    const resin = printerProfileSchema.parse({
      ...mslaProfile,
      buildVolumeMm: { x: 200, y: 120, z: 1500 },
      axes: {
        x: { motion: 'belt' },
        y: { motion: 'belt' },
        z: { motion: 'leadScrew', pitchMm: 4 },
      },
    });
    assert.equal(resin.kinematics, 'MSLA');
    assert.equal(resin.buildVolumeMm.z, 1500);
    assert.equal(resin.axes.z.motion, 'leadScrew');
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
        messages: [
          {
            role: 'user',
            content: 'A 40mm cable clip',
            imageKeys: ['references/u/sketch.png'],
            images: [{ contentType: 'image/png', dataBase64: 'aGVsbG8=' }],
          },
        ],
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
    assert.equal(
      saveProjectRequestSchema.safeParse({
        project: '{"format":"nodestudio","version":1}',
        mesh: { format: 'stl', dataBase64: 'c29saWQ=' },
        projectKey: 'snapshots/other/project.nodestudio',
      }).success,
      false,
    );
    assert.equal(
      loadProjectResponseSchema.safeParse({
        projectKey: 'snapshots/user-1/project.nodestudio',
        project: '{"format":"nodestudio","version":1}',
        meshKey: 'artifacts/user-1/mesh.stl',
        mesh: { format: 'stl', dataBase64: 'c29saWQ=' },
      }).success,
      true,
    );
  });
});
