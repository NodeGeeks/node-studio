import {
  designChatStreamEventSchema,
  designGenerateResponseSchema,
  nodeGraphSchema,
  type DesignChatRequest,
  type DesignChatStreamEvent,
  type DesignGenerateRequest,
  type DesignGenerateResponse,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';
import { featureFloor, suggestedPins } from '../geometry/process-rules.js';

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function requestedMm(prompt: string): number | null {
  const match = /(\d+(?:\.\d+)?)\s*mm\b/i.exec(prompt);
  const raw = match?.[1];
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Local stand-in for `POST /v1/design/generate`.
 * The graph parses as a NodeGraph and follows the active process:
 * FDM walls stay at least `2 × nozzle`, MSLA sizes follow pixel pitch and layer height.
 */
export function mockNodeGraph(profile: PrinterProfile, prompt: string): NodeGraph {
  const floor = featureFloor(profile);
  const pins = suggestedPins(profile);
  const bed = profile.buildVolumeMm;
  const requested = requestedMm(prompt);
  const designHeight =
    profile.kinematics === 'MSLA' || profile.kinematics === 'LASER'
      ? Math.max(floor.minZMm, 2)
      : Math.max(floor.minZMm, 4);
  let width = requested === null ? Math.min(bed.x * 0.55, 48) : Math.min(requested, 5_000);
  let depth = Math.min(bed.y * 0.55, 28);
  let height = Math.min(bed.z * 0.4, designHeight);
  width = roundMm(Math.max(width, floor.minXyMm));
  depth = roundMm(Math.max(depth, floor.minXyMm));
  height = roundMm(Math.max(height, floor.minZMm));

  const baseHole =
    profile.kinematics === 'MSLA' || profile.kinematics === 'LASER'
      ? Math.max(floor.minXyMm, 2)
      : profile.kinematics === 'CNC'
        ? Math.max(profile.toolDiameterMm, 2)
        : Math.max(profile.nozzleDiameterMm, 2);
  let holeRadius = roundMm(baseHole + profile.clearanceToleranceMm);
  const span = Math.min(width, depth);
  if (holeRadius * 2 >= span - 0.2) {
    holeRadius = roundMm(Math.max(0.2, span / 4));
  }

  const graph = {
    version: 1 as const,
    units: 'mm' as const,
    nodes: [
      {
        id: 'stock',
        type: 'BasePrimitive' as const,
        name: 'Stock',
        primitive: { kind: 'box' as const, widthMm: width, depthMm: depth, heightMm: height },
        positionMm: { x: 0, y: 0, z: roundMm(height / 2) },
        rotationDeg: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'body',
        type: 'Extrude' as const,
        name: 'Body',
        profileNodeId: 'stock',
        heightMm: height,
      },
      {
        id: 'cutter',
        type: 'BasePrimitive' as const,
        name: 'Cutter',
        primitive: {
          kind: 'cylinder' as const,
          radiusMm: holeRadius,
          heightMm: roundMm(Math.min(5_000, height + 4)),
        },
        positionMm: { x: 0, y: 0, z: roundMm(height / 2) },
        rotationDeg: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'diff',
        type: 'Boolean' as const,
        name: 'BooleanDiff',
        operation: 'difference' as const,
      },
      {
        id: 'edges',
        type: 'Fillet' as const,
        name: 'Edges',
        radiusMm: roundMm(Math.min(1.5, Math.max(0.2, floor.minZMm))),
      },
      {
        id: 'split',
        type: 'AutoSplitWithPins' as const,
        name: 'Split',
        maxSizeMm: { x: bed.x, y: bed.y, z: bed.z },
        pinDiameterMm: pins.pinDiameterMm,
        pinLengthMm: pins.pinLengthMm,
        pinClearanceMm: pins.pinClearanceMm,
      },
    ],
    edges: [
      { id: 'e-body', source: 'body', target: 'diff', targetHandle: 'a' },
      { id: 'e-cutter', source: 'cutter', target: 'diff', targetHandle: 'b' },
      { id: 'e-diff', source: 'diff', target: 'edges' },
      { id: 'e-edges', source: 'edges', target: 'split' },
    ],
  };
  return nodeGraphSchema.parse(graph);
}

function chatText(profile: PrinterProfile): string {
  const bed = profile.buildVolumeMm;
  const volume = `${bed.x} × ${bed.y} × ${bed.z} mm`;
  if (profile.kinematics === 'MSLA') {
    const pixel = roundMm(profile.xyResolutionMicrons / 1000);
    return `This is an MSLA part in a ${volume} vat on ${profile.name}. Resin detail follows the ${profile.xyResolutionMicrons} µm pixel pitch (${pixel} mm in XY) and layers from ${profile.minLayerHeightMm} to ${profile.maxLayerHeightMm} mm. Material is ${profile.materialType}, with ${profile.clearanceToleranceMm} mm clearance. Material shrinkage is ${profile.materialShrinkagePercent}%. I can place a graph for this request on the bed.`;
  }
  if (profile.kinematics === 'CNC') {
    return `This is a CNC mill job in a ${volume} work area on ${profile.name}. Features follow the ${profile.toolDiameterMm} mm tool. Stepdown is ${profile.stepdownMm} mm and feed is ${profile.millFeedMmMin} mm/min. There is no nozzle and no resin vat. I can place a graph for this request on the bed.`;
  }
  if (profile.kinematics === 'LASER') {
    return `This is a laser ${profile.laserMode} job in a ${volume} work area on ${profile.name}. Power is S${profile.laserPowerS} and speed is ${profile.laserSpeedMmMin} mm/min. There is no nozzle and no resin vat. I can place a graph for this request on the bed.`;
  }
  const wall = roundMm(2 * profile.nozzleDiameterMm);
  return `This is an FDM part on a ${volume} bed (${profile.name}). Keep walls at least ${wall} mm, which is 2 × the ${profile.nozzleDiameterMm} mm nozzle. Layers run ${profile.minLayerHeightMm} to ${profile.maxLayerHeightMm} mm in ${profile.materialType}, with ${profile.clearanceToleranceMm} mm clearance. Material shrinkage is ${profile.materialShrinkagePercent}%. I can place a graph for this request on the bed.`;
}

function tokenChunks(text: string): string[] {
  const chunks: string[] = [];
  const size = 24;
  for (let index = 0; index < text.length; index += size) chunks.push(text.slice(index, index + size));
  return chunks;
}

export function mockChatEvents(request: DesignChatRequest): DesignChatStreamEvent[] {
  const sessionId = request.sessionId ?? 'mock-session';
  const last = request.messages[request.messages.length - 1];
  const seen = last?.images && last.images.length > 0 ? 'I see the reference image. ' : '';
  const text = `${seen}${chatText(request.printerProfile)}`;
  const events: DesignChatStreamEvent[] = [
    { type: 'session', sessionId },
    ...tokenChunks(text).map((chunk) => ({ type: 'token' as const, text: chunk })),
    { type: 'done', sessionId },
  ];
  return events.map((event) => designChatStreamEventSchema.parse(event));
}

export function mockChatSse(request: DesignChatRequest): string {
  return mockChatEvents(request).map((event) => `data: ${JSON.stringify(event)}\n\n`).join('');
}

export function mockGenerate(request: DesignGenerateRequest, nowMs = Date.now()): DesignGenerateResponse {
  return designGenerateResponseSchema.parse({
    jobId: `mock-job-${nowMs.toString(36)}`,
    status: 'succeeded',
    nodeGraph: mockNodeGraph(request.printerProfile, request.prompt),
  });
}
