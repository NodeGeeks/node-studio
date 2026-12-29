import type { PrinterProfile } from '@nodestudio/shared';
import { axisFeeds, segmentFeedMmS, type AxisFeeds } from './axis-motion.js';
import { infillNote } from './infill.js';
import type { SlicePlan, SlicePoint } from './slice-plan.js';

const filamentDiameterMm = 1.75;

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function extrusionMm(length: number, layerHeightMm: number, nozzleDiameterMm: number): number {
  const bead = nozzleDiameterMm * layerHeightMm * length;
  const filament = Math.PI * (filamentDiameterMm / 2) ** 2;
  if (!(filament > 0)) return 0;
  return bead / filament;
}

/** Simple perimeter G-code for a local plan. MSLA files list layers and do not extrude. */
export function planToGcode(plan: SlicePlan, profile: PrinterProfile): string {
  const lines = [
    '; NodeStudio local slice plan',
    plan.kinematics === 'MSLA'
      ? '; Resin has no nozzle. This file lists layers and does not extrude.'
      : '; This is not an OrcaSlicer or PrusaSlicer toolpath.',
    `; kinematics: ${plan.kinematics}`,
    `; layer height mm: ${plan.layerHeightMm}`,
    'G21',
    'G90',
  ];
  const feeds = plan.kinematics === 'FDM' ? axisFeeds(profile) : null;
  if (plan.kinematics === 'FDM' && feeds) {
    lines.push('M82');
    lines.push(`M104 S${Math.round(profile.hotendTempC)} ; hotend`);
    lines.push(`M140 S${Math.round(profile.bedTempC)} ; bed`);
    lines.push(`; print speed mm/s: ${profile.printSpeedMmS}`);
    const infill = infillNote(profile);
    if (infill) lines.push(`; ${infill}`);
    lines.push(
      `; axis feeds mm/s: X ${feeds.xFeedMmS} ${profile.axes.x.motion}, Y ${feeds.yFeedMmS} ${profile.axes.y.motion}, Z ${feeds.zFeedMmS} ${profile.axes.z.motion}`,
    );
  } else {
    lines.push('; This text is not a printer file. Export SL1 writes the resin slice.');
    lines.push(`; normal exposure seconds: ${profile.exposureTimeS}`);
  }
  let extruded = 0;
  const beadMm =
    plan.kinematics === 'FDM' ? Math.max(profile.nozzleDiameterMm, 0.05) : profile.nozzleDiameterMm;
  function extrudeLoop(loop: SlicePoint[] | undefined, widthMm: number): void {
    const first = loop?.[0];
    if (!first || !loop || !feeds) return;
    lines.push(`G0 X${first.x.toFixed(3)} Y${first.y.toFixed(3)} F3000`);
    for (let index = 1; index < loop.length; index += 1) {
      const previous = loop[index - 1];
      const point = loop[index];
      if (!previous || !point) continue;
      const length = Math.hypot(point.x - previous.x, point.y - previous.y);
      extruded = roundMm(extruded + extrusionMm(length, plan.layerHeightMm, widthMm));
      const feed = Math.round(segmentFeedMmS(point.x - previous.x, point.y - previous.y, feeds) * 60);
      lines.push(`G1 X${point.x.toFixed(3)} Y${point.y.toFixed(3)} E${extruded.toFixed(5)} F${feed}`);
    }
  }
  for (const layer of plan.layers) {
    lines.push(`;LAYER:${layer.index}`);
    const firstModel = layer.loops[0]?.[0];
    const firstSupport = layer.supportLoops?.[0]?.[0];
    if (!firstModel && !firstSupport) {
      lines.push(`G0 Z${layer.zMm.toFixed(3)}`);
      continue;
    }
    lines.push(`G0 Z${layer.zMm.toFixed(3)} F${zFeed(feeds)}`);
    if (plan.kinematics === 'MSLA' || !feeds) continue;
    if (layer.loops.length > 0) {
      for (let loopIndex = 0; loopIndex < layer.loops.length; loopIndex += 1) {
        lines.push(loopIndex === 0 ? ';TYPE:Perimeter' : ';TYPE:FILL');
        extrudeLoop(layer.loops[loopIndex], beadMm);
      }
    }
    if (layer.supportLoops && layer.supportLoops.length > 0) {
      lines.push(';TYPE:Support');
      const supportWidth = beadMm;
      for (const loop of layer.supportLoops) extrudeLoop(loop, supportWidth);
    }
  }
  lines.push('; end');
  return `${lines.join('\n')}\n`;
}

function zFeed(feeds: AxisFeeds | null): number {
  if (!feeds) return 600;
  return Math.round(feeds.zFeedMmS * 60);
}

interface Motion {
  x?: number;
  y?: number;
  z?: number;
  e?: number;
}

function motionOf(line: string): { command: 'G0' | 'G1'; words: Motion } | null {
  const stripped = line.replace(/;.*$/, '').trim();
  if (!stripped) return null;
  const match = /^(G0?1|G0?0|G00|G01)\b(.*)$/i.exec(stripped);
  if (!match) return null;
  const raw = match[1]?.toUpperCase() ?? '';
  const kind: 'G0' | 'G1' = raw === 'G0' || raw === 'G00' ? 'G0' : 'G1';
  const words: Motion = {};
  for (const part of (match[2] ?? '').trim().split(/\s+/)) {
    const axis = /^([XYZE])(-?\d+(?:\.\d+)?)$/i.exec(part);
    if (!axis?.[1] || !axis[2]) continue;
    const value = Number(axis[2]);
    if (!Number.isFinite(value)) continue;
    const key = axis[1].toLowerCase() as keyof Motion;
    words[key] = value;
  }
  return { command: kind, words };
}

/**
 * Extrusion moves grouped by Z, or by a `;LAYER:` comment.
 * Travel moves break the polyline. Coordinates are absolute millimetres.
 */
function supportComment(line: string): boolean | null {
  if (/;\s*(TYPE|FEATURE)\s*:/i.test(line) === false) return null;
  return /support/i.test(line);
}

export function parseGcodeLayers(gcode: string): SlicePlan {
  let x = 0;
  let y = 0;
  let z = 0;
  let e = 0;
  const layers: SlicePlan['layers'] = [];
  let current: SlicePoint[] = [];
  let layerIndex = 0;
  let support = false;

  function finishLoop(): void {
    const layer = layers[layers.length - 1];
    if (current.length > 1 && layer) {
      if (support) {
        layer.supportLoops = layer.supportLoops ?? [];
        layer.supportLoops.push(current);
      } else {
        layer.loops.push(current);
      }
    }
    current = [];
  }

  function ensureLayer(nextZ: number, forced: boolean): void {
    const layer = layers[layers.length - 1];
    if (!layer || forced || Math.abs(layer.zMm - nextZ) > 1e-4) {
      finishLoop();
      layers.push({ index: layerIndex, zMm: roundMm(nextZ), loops: [], supportLoops: [] });
      layerIndex += 1;
    }
  }

  for (const line of gcode.split(/\r?\n/)) {
    if (/;\s*LAYER(?:_CHANGE)?:/i.test(line)) {
      const tagged = /;\s*LAYER:\s*(-?\d+(?:\.\d+)?)/i.exec(line);
      if (tagged?.[1]) layerIndex = Number(tagged[1]);
      ensureLayer(z, true);
      continue;
    }
    const role = supportComment(line);
    if (role !== null) {
      finishLoop();
      support = role;
      continue;
    }
    const motion = motionOf(line);
    if (!motion) continue;
    const nextX = motion.words.x ?? x;
    const nextY = motion.words.y ?? y;
    const nextZ = motion.words.z ?? z;
    const nextE = motion.words.e ?? e;
    const extruding = motion.command === 'G1' && motion.words.e !== undefined && nextE > e + 1e-6;
    if (extruding) {
      ensureLayer(nextZ, false);
      if (current.length === 0) current.push({ x: roundMm(x), y: roundMm(y) });
      current.push({ x: roundMm(nextX), y: roundMm(nextY) });
    } else if (motion.words.x !== undefined || motion.words.y !== undefined || motion.words.z !== undefined) {
      finishLoop();
    }
    x = nextX;
    y = nextY;
    z = nextZ;
    e = nextE;
  }
  finishLoop();
  const withMoves = layers
    .filter((layer) => layer.loops.length > 0 || (layer.supportLoops?.length ?? 0) > 0)
    .map((layer, index) => ({ ...layer, index }));
  return {
    source: 'gcode',
    kinematics: 'FDM',
    layerHeightMm: withMoves.length > 1 ? roundMm(Math.abs((withMoves[1]?.zMm ?? 0) - (withMoves[0]?.zMm ?? 0))) : (withMoves[0]?.zMm ?? 0),
    layers: withMoves,
    note: withMoves.length === 0 ? 'The G-code has no extrusion moves.' : `Slicer toolpath, ${withMoves.length} layers.`,
  };
}
