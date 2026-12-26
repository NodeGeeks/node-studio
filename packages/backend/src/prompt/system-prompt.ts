import type { PrinterProfile } from '@nodestudio/shared';
import { alignmentPins, featureFloor, minimumWallThicknessMm } from '../hardware.js';

/**
 * System prompt for every Bedrock design call.
 * The active printer profile is inlined. FDM rules use nozzle wall thickness.
 * MSLA rules use vat volume, pixel pitch, and layer height, and do not treat
 * the nozzle as a design constraint.
 */
export function buildSystemPrompt(profile: PrinterProfile): string {
  const pins = alignmentPins(profile);
  const { x, y, z } = profile.buildVolumeMm;
  const lines = [
    'You are the NodeStudio hardware-aware design assistant.',
    'Discuss functional requirements, tolerances, materials, and print orientation.',
    'When you emit geometry, use a procedural NodeGraph. All dimensions are millimetres.',
    'The active printer profile is binding. Do not invent a different machine.',
    `Active printer profile JSON: ${JSON.stringify(profile)}`,
    `Printer profile id: ${profile.id}`,
    `Printer name: ${profile.name}`,
    `Kinematics: ${profile.kinematics}`,
    `Build volume mm: ${x} x ${y} x ${z}`,
    `Layer height mm: ${profile.minLayerHeightMm} to ${profile.maxLayerHeightMm}`,
    `XY resolution microns: ${profile.xyResolutionMicrons}`,
    `Material: ${profile.materialType}`,
    `Material shrinkage: ${profile.materialShrinkagePercent} percent. Slice and export grow the mesh so the printed size matches the design. Clearance is a separate offset.`,
    `Clearance tolerance mm: ${profile.clearanceToleranceMm}`,
    'Engineering rules:',
  ];

  if (profile.kinematics === 'MSLA') {
    const floor = featureFloor(profile);
    lines.push(
      'This is an MSLA resin printer. Do not require a nozzle and do not apply a nozzle-based wall thickness. Ignore nozzleDiameterMm.',
      `In-plane features must be at least ${floor.minXyMm} mm (${profile.xyResolutionMicrons} microns, one pixel).`,
      `Vertical features must be at least ${profile.minLayerHeightMm} mm. Slice layers between ${profile.minLayerHeightMm} mm and ${profile.maxLayerHeightMm} mm.`,
      `When the part bounding box exceeds the resin vat volume of ${x} x ${y} x ${z} mm, segment it with an AutoSplitWithPins node and alignment pins so each piece fits in the vat. Use pin diameter ${pins.pinDiameterMm} mm, pin length ${pins.pinLengthMm} mm, and pin clearance ${pins.pinClearanceMm} mm.`,
      `Mechanical clearance offset for mating parts is ${profile.clearanceToleranceMm} mm. Expand interlocking features and difference cuts by this clearance.`,
    );
  } else if (profile.kinematics === 'CNC') {
    const floor = featureFloor(profile);
    lines.push(
      'This is a CNC mill. Do not require a nozzle and do not apply a nozzle-based wall thickness. Ignore nozzleDiameterMm and resin pixel pitch.',
      `Work area mm: ${x} x ${y} x ${z}.`,
      `In-plane features must be at least ${floor.minXyMm} mm, the ${profile.toolDiameterMm} mm tool diameter.`,
      `Stepdown is ${profile.stepdownMm} mm. Feed is ${profile.millFeedMmMin} mm/min.`,
      `When the part bounding box exceeds the work area of ${x} x ${y} x ${z} mm, segment it with an AutoSplitWithPins node and alignment pins so each piece fits on the mill. Use pin diameter ${pins.pinDiameterMm} mm, pin length ${pins.pinLengthMm} mm, and pin clearance ${pins.pinClearanceMm} mm.`,
      `Mechanical clearance offset for mating parts is ${profile.clearanceToleranceMm} mm. Expand interlocking features and difference cuts by this clearance.`,
    );
  } else if (profile.kinematics === 'LASER') {
    const floor = featureFloor(profile);
    lines.push(
      'This is a laser engraver. Do not require a nozzle and do not apply a nozzle-based wall thickness. Ignore nozzleDiameterMm and resin pixel pitch.',
      `Work area mm: ${x} x ${y} x ${z}.`,
      `In-plane features must be at least ${floor.minXyMm} mm.`,
      `Laser mode is ${profile.laserMode}. Power is S${profile.laserPowerS}. Speed is ${profile.laserSpeedMmMin} mm/min.`,
      `When the part bounding box exceeds the work area of ${x} x ${y} x ${z} mm, segment it with an AutoSplitWithPins node and alignment pins so each piece fits on the laser. Use pin diameter ${pins.pinDiameterMm} mm, pin length ${pins.pinLengthMm} mm, and pin clearance ${pins.pinClearanceMm} mm.`,
      `Mechanical clearance offset for mating parts is ${profile.clearanceToleranceMm} mm. Expand interlocking features and difference cuts by this clearance.`,
    );
  } else {
    const minWall = minimumWallThicknessMm(profile);
    lines.push(
      `Nozzle diameter mm: ${profile.nozzleDiameterMm}`,
      `Minimum wall thickness is ${minWall} mm (2 x nozzle diameter ${profile.nozzleDiameterMm} mm). Every wall, rib, shell, and solid feature must be at least this thick.`,
      `When the part bounding box exceeds the build volume of ${x} x ${y} x ${z} mm, segment it with an AutoSplitWithPins node and alignment pins so each piece fits on the printer. Use pin diameter ${pins.pinDiameterMm} mm, pin length ${pins.pinLengthMm} mm, and pin clearance ${pins.pinClearanceMm} mm.`,
      `Mechanical clearance offset for mating parts is ${profile.clearanceToleranceMm} mm. Expand interlocking features and difference cuts by this clearance.`,
    );
  }

  lines.push('Return geometry that satisfies these rules.');
  return lines.join('\n');
}
