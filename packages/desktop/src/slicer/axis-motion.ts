import type { AxisDrive, PrinterProfile } from '@nodestudio/shared';
import type { SlicePlan } from './slice-plan.js';

/**
 * Practical motor ceilings, in revolutions per minute.
 * A lead screw is kept slower so it does not skip. A ball screw can spin faster.
 * A belt has no pitch, so the requested print speed is its limit.
 */
const leadScrewRpm = 180;
const ballScrewRpm = 600;

export interface AxisFeeds {
  xFeedMmS: number;
  yFeedMmS: number;
  zFeedMmS: number;
}

function roundFeed(value: number): number {
  return Math.round(value * 10) / 10;
}

/** How fast that drive can move, before the print-speed request. A belt is not pitch-limited; 200 mm/s is the cruise used here. */
export function driveSpeedMmS(drive: AxisDrive): number {
  if (drive.motion === 'belt') return 200;
  const rpm = drive.motion === 'ballScrew' ? ballScrewRpm : leadScrewRpm;
  const pitch = drive.pitchMm ?? 8;
  return roundFeed((pitch * rpm) / 60);
}

/**
 * XY print feed is the slower of the requested speed and what the drive can do.
 * Z hops use the drive itself, so a fine lead screw stays slow and a ball screw can be faster than the print speed.
 */
export function axisFeeds(profile: PrinterProfile): AxisFeeds {
  const requested = profile.printSpeedMmS;
  return {
    xFeedMmS: roundFeed(Math.min(requested, driveSpeedMmS(profile.axes.x))),
    yFeedMmS: roundFeed(Math.min(requested, driveSpeedMmS(profile.axes.y))),
    zFeedMmS: roundFeed(
      profile.axes.z.motion === 'belt' ? Math.min(requested, driveSpeedMmS(profile.axes.z)) : driveSpeedMmS(profile.axes.z),
    ),
  };
}

export function segmentFeedMmS(dx: number, dy: number, feeds: AxisFeeds): number {
  const x = Math.abs(dx);
  const y = Math.abs(dy);
  if (x < 1e-6 && y < 1e-6) return Math.min(feeds.xFeedMmS, feeds.yFeedMmS);
  if (x < 1e-6) return feeds.yFeedMmS;
  if (y < 1e-6) return feeds.xFeedMmS;
  return Math.min(feeds.xFeedMmS, feeds.yFeedMmS);
}

/** Seconds for the local plan: perimeter time plus Z hops. Not a full slicer estimate. */
export function estimatePlanSeconds(plan: SlicePlan, feeds: AxisFeeds): number {
  let seconds = 0;
  let previousZ = 0;
  for (const layer of plan.layers) {
    seconds += Math.abs(layer.zMm - previousZ) / Math.max(feeds.zFeedMmS, 0.1);
    previousZ = layer.zMm;
    const paths = [...layer.loops, ...(layer.supportLoops ?? [])];
    for (const loop of paths) {
      for (let index = 1; index < loop.length; index += 1) {
        const previous = loop[index - 1];
        const point = loop[index];
        if (!previous || !point) continue;
        const dx = point.x - previous.x;
        const dy = point.y - previous.y;
        const length = Math.hypot(dx, dy);
        seconds += length / Math.max(segmentFeedMmS(dx, dy, feeds), 0.1);
      }
    }
  }
  return seconds;
}

export function formatDuration(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  if (whole < 90) return `About ${whole} s`;
  const minutes = Math.round(whole / 60);
  if (minutes < 90) return `About ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `About ${hours} h ${rest} min` : `About ${hours} h`;
}

function driveName(drive: AxisDrive): string {
  if (drive.motion === 'belt') return 'belt';
  const pitch = drive.pitchMm ?? 8;
  return drive.motion === 'ballScrew' ? `${pitch} mm ball screw` : `${pitch} mm lead screw`;
}

/**
 * One sentence for the slicer panel. FDM only.
 * MSLA has no nozzle toolpath, so this stays empty.
 */
export function motionSummary(profile: PrinterProfile, plan: SlicePlan): string {
  if (profile.kinematics !== 'FDM' || plan.layers.length === 0) return '';
  const feeds = axisFeeds(profile);
  const duration = formatDuration(estimatePlanSeconds(plan, feeds));
  const travel =
    profile.buildVolumeMm.z >= 1000 ? ` This Z axis can travel ${Math.round(profile.buildVolumeMm.z)} mm.` : '';
  return `${duration}. X ${driveName(profile.axes.x)} ${feeds.xFeedMmS} mm/s, Y ${driveName(profile.axes.y)} ${feeds.yFeedMmS} mm/s, Z ${driveName(profile.axes.z)} ${feeds.zFeedMmS} mm/s.${travel}`;
}
