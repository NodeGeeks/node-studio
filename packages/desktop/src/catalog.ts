import {
  defaultAxisDrives,
  printerProfileSchema,
  type AxisDrives,
  type PrinterProfile,
} from '@nodestudio/shared';
import { tallGantryProfile } from './profiles.js';

export type CatalogJob = 'filament' | 'resin' | 'mill' | 'laser';

export interface CatalogModel {
  id: string;
  brandId: string;
  brandName: string;
  name: string;
  detail: string;
  profile: PrinterProfile;
}

export interface CatalogBrand {
  id: string;
  name: string;
  detail: string;
  models: CatalogModel[];
}

const beltZ8: AxisDrives = defaultAxisDrives();
const coreXy: AxisDrives = {
  x: { motion: 'belt' },
  y: { motion: 'belt' },
  z: { motion: 'leadScrew', pitchMm: 8 },
};
const resinZ: AxisDrives = {
  x: { motion: 'belt' },
  y: { motion: 'belt' },
  z: { motion: 'leadScrew', pitchMm: 2 },
};
const millLeads: AxisDrives = {
  x: { motion: 'leadScrew', pitchMm: 4 },
  y: { motion: 'leadScrew', pitchMm: 4 },
  z: { motion: 'leadScrew', pitchMm: 2 },
};
const millBalls: AxisDrives = {
  x: { motion: 'ballScrew', pitchMm: 10 },
  y: { motion: 'ballScrew', pitchMm: 10 },
  z: { motion: 'ballScrew', pitchMm: 5 },
};
const millBelts: AxisDrives = {
  x: { motion: 'belt' },
  y: { motion: 'belt' },
  z: { motion: 'leadScrew', pitchMm: 8 },
};
const laserBelts: AxisDrives = {
  x: { motion: 'belt' },
  y: { motion: 'belt' },
  z: { motion: 'leadScrew', pitchMm: 2 },
};

function volume(x: number, y: number, z: number): { x: number; y: number; z: number } {
  return { x, y, z };
}

function mm(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}

function fdmDetail(x: number, y: number, z: number, nozzle: number): string {
  return `${mm(x)} × ${mm(y)} × ${mm(z)} mm, ${nozzle} mm nozzle`;
}

function resinDetail(x: number, y: number, z: number, xy: number): string {
  return `${mm(x)} × ${mm(y)} × ${mm(z)} mm vat, ${xy} µm XY`;
}

function millDetail(x: number, y: number, z: number): string {
  return `${mm(x)} × ${mm(y)} × ${mm(z)} mm work area`;
}

function laserDetail(x: number, y: number, z: number): string {
  return `${mm(x)} × ${mm(y)} × ${mm(z)} mm work area`;
}

function fdmProfile(input: {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  nozzle?: number;
  minLayer?: number;
  maxLayer?: number;
  speed?: number;
  hotend?: number;
  bed?: number;
  axes?: AxisDrives;
  material?: string;
}): PrinterProfile {
  const nozzle = input.nozzle ?? 0.4;
  return printerProfileSchema.parse({
    id: input.id,
    name: input.name,
    kinematics: 'FDM',
    buildVolumeMm: volume(input.x, input.y, input.z),
    nozzleDiameterMm: nozzle,
    minLayerHeightMm: input.minLayer ?? 0.08,
    maxLayerHeightMm: Math.min(input.maxLayer ?? 0.28, nozzle),
    xyResolutionMicrons: 100,
    materialType: input.material ?? 'PLA',
    clearanceToleranceMm: 0.2,
    axes: input.axes ?? beltZ8,
    printSpeedMmS: input.speed ?? 60,
    hotendTempC: input.hotend ?? 210,
    bedTempC: input.bed ?? 60,
  });
}

function mslaProfile(input: {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  xy: number;
  minLayer?: number;
  maxLayer?: number;
  exposure?: number;
  burnIn?: number;
  burnInS?: number;
  transition?: number;
  lift?: number;
  liftSpeed?: number;
  antiAliasing?: 'off' | 'smooth' | 'sharpen' | 'contrast';
  axes?: AxisDrives;
}): PrinterProfile {
  return printerProfileSchema.parse({
    id: input.id,
    name: input.name,
    kinematics: 'MSLA',
    buildVolumeMm: volume(input.x, input.y, input.z),
    nozzleDiameterMm: 0.05,
    minLayerHeightMm: input.minLayer ?? 0.01,
    maxLayerHeightMm: input.maxLayer ?? 0.1,
    xyResolutionMicrons: input.xy,
    materialType: 'Standard resin',
    clearanceToleranceMm: 0.15,
    axes: input.axes ?? resinZ,
    exposureTimeS: input.exposure ?? 2.5,
    burnInLayerCount: input.burnIn ?? 5,
    burnInExposureTimeS: input.burnInS ?? 30,
    transitionLayerCount: input.transition ?? 6,
    liftHeightMm: input.lift ?? 6,
    liftSpeedMmS: input.liftSpeed ?? 2,
    antiAliasing: input.antiAliasing ?? 'off',
  });
}

function millProfile(input: {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  tool?: number;
  stepdown?: number;
  feed?: number;
  plunge?: number;
  safeZ?: number;
  depth?: number;
  axes?: AxisDrives;
}): PrinterProfile {
  return printerProfileSchema.parse({
    id: input.id,
    name: input.name,
    kinematics: 'CNC',
    buildVolumeMm: volume(input.x, input.y, input.z),
    nozzleDiameterMm: 0.4,
    minLayerHeightMm: 0.1,
    maxLayerHeightMm: 1,
    xyResolutionMicrons: 100,
    materialType: 'Plywood',
    clearanceToleranceMm: 0.1,
    axes: input.axes ?? millLeads,
    toolDiameterMm: input.tool ?? 3.175,
    stepdownMm: input.stepdown ?? 1,
    millFeedMmMin: input.feed ?? 800,
    millPlungeMmMin: input.plunge ?? 200,
    millSafeZMm: input.safeZ ?? 5,
    millDepthMm: input.depth ?? 6,
  });
}

function laserProfile(input: {
  id: string;
  name: string;
  x: number;
  y: number;
  z: number;
  power?: number;
  speed?: number;
  axes?: AxisDrives;
}): PrinterProfile {
  return printerProfileSchema.parse({
    id: input.id,
    name: input.name,
    kinematics: 'LASER',
    buildVolumeMm: volume(input.x, input.y, input.z),
    nozzleDiameterMm: 0.4,
    minLayerHeightMm: 0.1,
    maxLayerHeightMm: 1,
    xyResolutionMicrons: 100,
    materialType: 'Plywood',
    clearanceToleranceMm: 0.1,
    axes: input.axes ?? laserBelts,
    laserPowerS: input.power ?? 800,
    laserSpeedMmMin: input.speed ?? 1200,
    laserMode: 'engrave',
    laserPasses: 1,
  });
}

function model(
  brandId: string,
  brandName: string,
  id: string,
  name: string,
  detail: string,
  profile: PrinterProfile,
): CatalogModel {
  return { id, brandId, brandName, name, detail, profile };
}

function brand(id: string, name: string, models: CatalogModel[]): CatalogBrand {
  const count = models.length;
  return {
    id,
    name,
    detail: count === 1 ? '1 model' : `${count} models`,
    models,
  };
}

const filamentBrands: CatalogBrand[] = [
  brand('bambu-lab', 'Bambu Lab', [
    model('bambu-lab', 'Bambu Lab', 'bambu-a1-mini', 'A1 mini', fdmDetail(180, 180, 180, 0.4), fdmProfile({ id: 'bambu-a1-mini', name: 'Bambu Lab A1 mini', x: 180, y: 180, z: 180, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
    model('bambu-lab', 'Bambu Lab', 'bambu-a1', 'A1', fdmDetail(256, 256, 256, 0.4), fdmProfile({ id: 'bambu-a1', name: 'Bambu Lab A1', x: 256, y: 256, z: 256, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
    model('bambu-lab', 'Bambu Lab', 'bambu-p1p', 'P1P', fdmDetail(256, 256, 256, 0.4), fdmProfile({ id: 'bambu-p1p', name: 'Bambu Lab P1P', x: 256, y: 256, z: 256, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
    model('bambu-lab', 'Bambu Lab', 'bambu-p1s', 'P1S', fdmDetail(256, 256, 256, 0.4), fdmProfile({ id: 'bambu-p1s', name: 'Bambu Lab P1S', x: 256, y: 256, z: 256, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
    model('bambu-lab', 'Bambu Lab', 'bambu-x1-carbon', 'X1 Carbon', fdmDetail(256, 256, 256, 0.4), fdmProfile({ id: 'bambu-x1-carbon', name: 'Bambu Lab X1 Carbon', x: 256, y: 256, z: 256, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
    model('bambu-lab', 'Bambu Lab', 'bambu-x1e', 'X1E', fdmDetail(256, 256, 256, 0.4), fdmProfile({ id: 'bambu-x1e', name: 'Bambu Lab X1E', x: 256, y: 256, z: 256, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
    model('bambu-lab', 'Bambu Lab', 'bambu-h2d', 'H2D', fdmDetail(325, 320, 325, 0.4), fdmProfile({ id: 'bambu-h2d', name: 'Bambu Lab H2D', x: 325, y: 320, z: 325, speed: 200, hotend: 220, bed: 55, axes: coreXy })),
  ]),
  brand('prusa', 'Prusa', [
    model('prusa', 'Prusa', 'prusa-mini-plus', 'MINI+', fdmDetail(180, 180, 180, 0.4), fdmProfile({ id: 'prusa-mini-plus', name: 'Prusa MINI+', x: 180, y: 180, z: 180, minLayer: 0.05, maxLayer: 0.3, speed: 80, hotend: 215, bed: 60 })),
    model('prusa', 'Prusa', 'prusa-mk4s', 'MK4S', fdmDetail(250, 210, 220, 0.4), fdmProfile({ id: 'prusa-mk4s', name: 'Prusa MK4S', x: 250, y: 210, z: 220, minLayer: 0.05, maxLayer: 0.3, speed: 80, hotend: 215, bed: 60 })),
    model('prusa', 'Prusa', 'prusa-core-one', 'CORE One', fdmDetail(250, 220, 270, 0.4), fdmProfile({ id: 'prusa-core-one', name: 'Prusa CORE One', x: 250, y: 220, z: 270, minLayer: 0.05, maxLayer: 0.3, speed: 120, hotend: 215, bed: 60, axes: coreXy })),
    model('prusa', 'Prusa', 'prusa-core-one-l', 'CORE One L', fdmDetail(300, 300, 330, 0.4), fdmProfile({ id: 'prusa-core-one-l', name: 'Prusa CORE One L', x: 300, y: 300, z: 330, minLayer: 0.05, maxLayer: 0.3, speed: 120, hotend: 215, bed: 60, axes: coreXy })),
    model('prusa', 'Prusa', 'prusa-xl', 'XL', fdmDetail(360, 360, 360, 0.4), fdmProfile({ id: 'prusa-xl', name: 'Prusa XL', x: 360, y: 360, z: 360, minLayer: 0.05, maxLayer: 0.3, speed: 80, hotend: 215, bed: 60, axes: coreXy })),
  ]),
  brand('creality', 'Creality', [
    model('creality', 'Creality', 'creality-ender-3-v3-se', 'Ender-3 V3 SE', fdmDetail(220, 220, 250, 0.4), fdmProfile({ id: 'creality-ender-3-v3-se', name: 'Creality Ender-3 V3 SE', x: 220, y: 220, z: 250, speed: 80, hotend: 200, bed: 60 })),
    model('creality', 'Creality', 'creality-ender-3-v3', 'Ender-3 V3', fdmDetail(220, 220, 250, 0.4), fdmProfile({ id: 'creality-ender-3-v3', name: 'Creality Ender-3 V3', x: 220, y: 220, z: 250, speed: 150, hotend: 220, bed: 60 })),
    model('creality', 'Creality', 'creality-k1', 'K1', fdmDetail(220, 220, 250, 0.4), fdmProfile({ id: 'creality-k1', name: 'Creality K1', x: 220, y: 220, z: 250, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
    model('creality', 'Creality', 'creality-k1-max', 'K1 Max', fdmDetail(300, 300, 300, 0.4), fdmProfile({ id: 'creality-k1-max', name: 'Creality K1 Max', x: 300, y: 300, z: 300, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
    model('creality', 'Creality', 'creality-k2-plus', 'K2 Plus', fdmDetail(350, 350, 350, 0.4), fdmProfile({ id: 'creality-k2-plus', name: 'Creality K2 Plus', x: 350, y: 350, z: 350, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
    model('creality', 'Creality', 'creality-ender-5-max', 'Ender-5 Max', fdmDetail(400, 400, 400, 0.4), fdmProfile({ id: 'creality-ender-5-max', name: 'Creality Ender-5 Max', x: 400, y: 400, z: 400, speed: 150, hotend: 220, bed: 60 })),
  ]),
  brand('elegoo', 'Elegoo', [
    model('elegoo', 'Elegoo', 'elegoo-neptune-4', 'Neptune 4', fdmDetail(225, 225, 265, 0.4), fdmProfile({ id: 'elegoo-neptune-4', name: 'Elegoo Neptune 4', x: 225, y: 225, z: 265, speed: 150, hotend: 210, bed: 60 })),
    model('elegoo', 'Elegoo', 'elegoo-neptune-4-pro', 'Neptune 4 Pro', fdmDetail(225, 225, 265, 0.4), fdmProfile({ id: 'elegoo-neptune-4-pro', name: 'Elegoo Neptune 4 Pro', x: 225, y: 225, z: 265, speed: 150, hotend: 210, bed: 60 })),
    model('elegoo', 'Elegoo', 'elegoo-neptune-4-max', 'Neptune 4 Max', fdmDetail(420, 420, 480, 0.4), fdmProfile({ id: 'elegoo-neptune-4-max', name: 'Elegoo Neptune 4 Max', x: 420, y: 420, z: 480, speed: 150, hotend: 210, bed: 60 })),
    model('elegoo', 'Elegoo', 'elegoo-orangestorm-giga', 'OrangeStorm Giga', fdmDetail(800, 800, 1000, 0.6), fdmProfile({ id: 'elegoo-orangestorm-giga', name: 'Elegoo OrangeStorm Giga', x: 800, y: 800, z: 1000, nozzle: 0.6, minLayer: 0.16, maxLayer: 0.4, speed: 150, hotend: 220, bed: 60 })),
  ]),
  brand('anycubic', 'Anycubic', [
    model('anycubic', 'Anycubic', 'anycubic-kobra-2', 'Kobra 2', fdmDetail(220, 220, 250, 0.4), fdmProfile({ id: 'anycubic-kobra-2', name: 'Anycubic Kobra 2', x: 220, y: 220, z: 250, speed: 80, hotend: 210, bed: 60 })),
    model('anycubic', 'Anycubic', 'anycubic-kobra-3', 'Kobra 3', fdmDetail(250, 250, 260, 0.4), fdmProfile({ id: 'anycubic-kobra-3', name: 'Anycubic Kobra 3', x: 250, y: 250, z: 260, speed: 150, hotend: 220, bed: 60 })),
    model('anycubic', 'Anycubic', 'anycubic-kobra-s1', 'Kobra S1', fdmDetail(250, 250, 250, 0.4), fdmProfile({ id: 'anycubic-kobra-s1', name: 'Anycubic Kobra S1', x: 250, y: 250, z: 250, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
  ]),
  brand('flashforge', 'FlashForge', [
    model('flashforge', 'FlashForge', 'flashforge-adventurer-5m', 'Adventurer 5M', fdmDetail(220, 220, 220, 0.4), fdmProfile({ id: 'flashforge-adventurer-5m', name: 'FlashForge Adventurer 5M', x: 220, y: 220, z: 220, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
    model('flashforge', 'FlashForge', 'flashforge-adventurer-5m-pro', 'Adventurer 5M Pro', fdmDetail(220, 220, 220, 0.4), fdmProfile({ id: 'flashforge-adventurer-5m-pro', name: 'FlashForge Adventurer 5M Pro', x: 220, y: 220, z: 220, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
  ]),
  brand('qidi', 'QIDI', [
    model('qidi', 'QIDI', 'qidi-q1-pro', 'Q1 Pro', fdmDetail(245, 245, 240, 0.4), fdmProfile({ id: 'qidi-q1-pro', name: 'QIDI Q1 Pro', x: 245, y: 245, z: 240, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
    model('qidi', 'QIDI', 'qidi-plus-4', 'Plus 4', fdmDetail(305, 305, 280, 0.4), fdmProfile({ id: 'qidi-plus-4', name: 'QIDI Plus 4', x: 305, y: 305, z: 280, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
  ]),
  brand('sovol', 'Sovol', [
    model('sovol', 'Sovol', 'sovol-sv06', 'SV06', fdmDetail(220, 220, 250, 0.4), fdmProfile({ id: 'sovol-sv06', name: 'Sovol SV06', x: 220, y: 220, z: 250, speed: 80, hotend: 210, bed: 60 })),
    model('sovol', 'Sovol', 'sovol-sv08', 'SV08', fdmDetail(350, 350, 345, 0.4), fdmProfile({ id: 'sovol-sv08', name: 'Sovol SV08', x: 350, y: 350, z: 345, speed: 150, hotend: 220, bed: 60, axes: coreXy })),
  ]),
  brand('voron', 'Voron', [
    model('voron', 'Voron', 'voron-0-2', '0.2', fdmDetail(120, 120, 120, 0.4), fdmProfile({ id: 'voron-0-2', name: 'Voron 0.2', x: 120, y: 120, z: 120, speed: 120, hotend: 215, bed: 60, axes: coreXy })),
    model('voron', 'Voron', 'voron-trident-300', 'Trident 300', fdmDetail(300, 300, 250, 0.4), fdmProfile({ id: 'voron-trident-300', name: 'Voron Trident 300', x: 300, y: 300, z: 250, speed: 120, hotend: 215, bed: 60, axes: coreXy })),
    model('voron', 'Voron', 'voron-2-4-350', '2.4 350', fdmDetail(350, 350, 350, 0.4), fdmProfile({ id: 'voron-2-4-350', name: 'Voron 2.4 350', x: 350, y: 350, z: 350, speed: 120, hotend: 215, bed: 60, axes: coreXy })),
  ]),
  brand('ultimaker', 'UltiMaker', [
    model('ultimaker', 'UltiMaker', 'ultimaker-s5', 'S5', fdmDetail(330, 240, 300, 0.4), fdmProfile({ id: 'ultimaker-s5', name: 'UltiMaker S5', x: 330, y: 240, z: 300, speed: 70, hotend: 210, bed: 60 })),
    model('ultimaker', 'UltiMaker', 'ultimaker-s7', 'S7', fdmDetail(330, 240, 300, 0.4), fdmProfile({ id: 'ultimaker-s7', name: 'UltiMaker S7', x: 330, y: 240, z: 300, speed: 70, hotend: 210, bed: 60 })),
  ]),
  brand('raise3d', 'Raise3D', [
    model('raise3d', 'Raise3D', 'raise3d-pro3', 'Pro3', fdmDetail(300, 300, 300, 0.4), fdmProfile({ id: 'raise3d-pro3', name: 'Raise3D Pro3', x: 300, y: 300, z: 300, speed: 70, hotend: 210, bed: 60 })),
  ]),
  brand('snapmaker', 'Snapmaker', [
    model('snapmaker', 'Snapmaker', 'snapmaker-artisan-fdm', 'Artisan', fdmDetail(400, 400, 400, 0.4), fdmProfile({ id: 'snapmaker-artisan-fdm', name: 'Snapmaker Artisan', x: 400, y: 400, z: 400, speed: 80, hotend: 210, bed: 60 })),
  ]),
  brand('ankermake', 'AnkerMake', [
    model('ankermake', 'AnkerMake', 'ankermake-m5', 'M5', fdmDetail(235, 235, 250, 0.4), fdmProfile({ id: 'ankermake-m5', name: 'AnkerMake M5', x: 235, y: 235, z: 250, speed: 150, hotend: 220, bed: 60 })),
    model('ankermake', 'AnkerMake', 'ankermake-m5c', 'M5C', fdmDetail(220, 220, 250, 0.4), fdmProfile({ id: 'ankermake-m5c', name: 'AnkerMake M5C', x: 220, y: 220, z: 250, speed: 150, hotend: 220, bed: 60 })),
  ]),
];

const resinBrands: CatalogBrand[] = [
  brand('elegoo', 'Elegoo', [
    model('elegoo', 'Elegoo', 'elegoo-mars-5', 'Mars 5', resinDetail(143.43, 89.6, 150, 35), mslaProfile({ id: 'elegoo-mars-5', name: 'Elegoo Mars 5', x: 143.43, y: 89.6, z: 150, xy: 35, maxLayer: 0.2, exposure: 2.5 })),
    model('elegoo', 'Elegoo', 'elegoo-mars-5-ultra', 'Mars 5 Ultra', resinDetail(153.36, 77.76, 165, 18), mslaProfile({ id: 'elegoo-mars-5-ultra', name: 'Elegoo Mars 5 Ultra', x: 153.36, y: 77.76, z: 165, xy: 18, maxLayer: 0.2, exposure: 2 })),
    model('elegoo', 'Elegoo', 'elegoo-saturn-4-ultra', 'Saturn 4 Ultra', resinDetail(218.88, 122.88, 220, 24), mslaProfile({ id: 'elegoo-saturn-4-ultra', name: 'Elegoo Saturn 4 Ultra', x: 218.88, y: 122.88, z: 220, xy: 24, maxLayer: 0.2, exposure: 2.5 })),
    model('elegoo', 'Elegoo', 'elegoo-saturn-4-ultra-16k', 'Saturn 4 Ultra 16K', resinDetail(211.68, 118.37, 220, 19), mslaProfile({ id: 'elegoo-saturn-4-ultra-16k', name: 'Elegoo Saturn 4 Ultra 16K', x: 211.68, y: 118.37, z: 220, xy: 19, maxLayer: 0.2, exposure: 2 })),
  ]),
  brand('anycubic', 'Anycubic', [
    model('anycubic', 'Anycubic', 'anycubic-photon-mono-4', 'Photon Mono 4', resinDetail(153.4, 87, 165, 17), mslaProfile({ id: 'anycubic-photon-mono-4', name: 'Anycubic Photon Mono 4', x: 153.4, y: 87, z: 165, xy: 17, maxLayer: 0.15, exposure: 2.5 })),
    model('anycubic', 'Anycubic', 'anycubic-photon-mono-m5s', 'Photon Mono M5s', resinDetail(218.88, 122.88, 200, 24), mslaProfile({ id: 'anycubic-photon-mono-m5s', name: 'Anycubic Photon Mono M5s', x: 218.88, y: 122.88, z: 200, xy: 24, maxLayer: 0.15, exposure: 2.5 })),
    model('anycubic', 'Anycubic', 'anycubic-photon-m3-max', 'Photon M3 Max', resinDetail(298, 164, 300, 46), mslaProfile({ id: 'anycubic-photon-m3-max', name: 'Anycubic Photon M3 Max', x: 298, y: 164, z: 300, xy: 46, maxLayer: 0.15, exposure: 3 })),
  ]),
  brand('phrozen', 'Phrozen', [
    model('phrozen', 'Phrozen', 'phrozen-sonic-mini-8k', 'Sonic Mini 8K', resinDetail(165, 72, 180, 22), mslaProfile({ id: 'phrozen-sonic-mini-8k', name: 'Phrozen Sonic Mini 8K', x: 165, y: 72, z: 180, xy: 22, maxLayer: 0.3, exposure: 2.5 })),
    model('phrozen', 'Phrozen', 'phrozen-sonic-mighty-8k', 'Sonic Mighty 8K', resinDetail(218, 123, 235, 28), mslaProfile({ id: 'phrozen-sonic-mighty-8k', name: 'Phrozen Sonic Mighty 8K', x: 218, y: 123, z: 235, xy: 28, maxLayer: 0.3, exposure: 2.5 })),
    model('phrozen', 'Phrozen', 'phrozen-sonic-mega-8k', 'Sonic Mega 8K', resinDetail(330, 185, 400, 43), mslaProfile({ id: 'phrozen-sonic-mega-8k', name: 'Phrozen Sonic Mega 8K', x: 330, y: 185, z: 400, xy: 43, maxLayer: 0.3, exposure: 3, axes: { x: { motion: 'belt' }, y: { motion: 'belt' }, z: { motion: 'ballScrew', pitchMm: 4 } } })),
  ]),
  brand('prusa', 'Prusa', [
    model('prusa', 'Prusa', 'prusa-sl1s-speed', 'SL1S SPEED', resinDetail(127, 80, 150, 49), mslaProfile({ id: 'prusa-sl1s-speed', name: 'Prusa SL1S SPEED', x: 127, y: 80, z: 150, xy: 49, minLayer: 0.025, maxLayer: 0.1, exposure: 1.6, burnInS: 25, lift: 5, liftSpeed: 1 })),
  ]),
  brand('formlabs', 'Formlabs', [
    model('formlabs', 'Formlabs', 'formlabs-form-4', 'Form 4', resinDetail(200, 125, 210, 50), mslaProfile({ id: 'formlabs-form-4', name: 'Formlabs Form 4', x: 200, y: 125, z: 210, xy: 50, minLayer: 0.025, maxLayer: 0.2, exposure: 2.5, antiAliasing: 'smooth' })),
    model('formlabs', 'Formlabs', 'formlabs-form-4l', 'Form 4L', resinDetail(353, 196, 350, 50), mslaProfile({ id: 'formlabs-form-4l', name: 'Formlabs Form 4L', x: 353, y: 196, z: 350, xy: 50, minLayer: 0.025, maxLayer: 0.2, exposure: 2.5, antiAliasing: 'smooth' })),
  ]),
  brand('creality', 'Creality', [
    model('creality', 'Creality', 'creality-halot-mage', 'Halot Mage', resinDetail(228, 128, 230, 30), mslaProfile({ id: 'creality-halot-mage', name: 'Creality Halot Mage', x: 228, y: 128, z: 230, xy: 30, maxLayer: 0.2, exposure: 2.5 })),
    model('creality', 'Creality', 'creality-halot-mage-pro', 'Halot Mage Pro', resinDetail(228, 128, 230, 30), mslaProfile({ id: 'creality-halot-mage-pro', name: 'Creality Halot Mage Pro', x: 228, y: 128, z: 230, xy: 30, maxLayer: 0.2, exposure: 2 })),
  ]),
];

const millBrands: CatalogBrand[] = [
  brand('carbide-3d', 'Carbide 3D', [
    model('carbide-3d', 'Carbide 3D', 'carbide-nomad-3', 'Nomad 3', millDetail(203, 203, 76), millProfile({ id: 'carbide-nomad-3', name: 'Carbide 3D Nomad 3', x: 203, y: 203, z: 76, feed: 600, plunge: 150, axes: millLeads })),
    model('carbide-3d', 'Carbide 3D', 'carbide-shapeoko-4', 'Shapeoko 4', millDetail(445, 445, 75), millProfile({ id: 'carbide-shapeoko-4', name: 'Carbide 3D Shapeoko 4', x: 445, y: 445, z: 75, feed: 1000, plunge: 250, axes: millBelts })),
    model('carbide-3d', 'Carbide 3D', 'carbide-shapeoko-5-pro-2x2', 'Shapeoko 5 Pro 2×2', millDetail(622, 622, 155), millProfile({ id: 'carbide-shapeoko-5-pro-2x2', name: 'Carbide 3D Shapeoko 5 Pro 2×2', x: 622, y: 622, z: 155, tool: 6.35, feed: 1500, plunge: 300, axes: millBalls })),
    model('carbide-3d', 'Carbide 3D', 'carbide-shapeoko-5-pro-4x2', 'Shapeoko 5 Pro 4×2', millDetail(1237, 622, 155), millProfile({ id: 'carbide-shapeoko-5-pro-4x2', name: 'Carbide 3D Shapeoko 5 Pro 4×2', x: 1237, y: 622, z: 155, tool: 6.35, feed: 1500, plunge: 300, axes: millBalls })),
    model('carbide-3d', 'Carbide 3D', 'carbide-shapeoko-5-pro-4x4', 'Shapeoko 5 Pro 4×4', millDetail(1237, 1237, 155), millProfile({ id: 'carbide-shapeoko-5-pro-4x4', name: 'Carbide 3D Shapeoko 5 Pro 4×4', x: 1237, y: 1237, z: 155, tool: 6.35, feed: 1500, plunge: 300, axes: millBalls })),
  ]),
  brand('onefinity', 'Onefinity', [
    model('onefinity', 'Onefinity', 'onefinity-apprentice', 'Apprentice', millDetail(419, 419, 114), millProfile({ id: 'onefinity-apprentice', name: 'Onefinity Apprentice', x: 419, y: 419, z: 114, feed: 1200, plunge: 250, axes: { x: { motion: 'ballScrew', pitchMm: 10 }, y: { motion: 'ballScrew', pitchMm: 10 }, z: { motion: 'ballScrew', pitchMm: 4 } } })),
    model('onefinity', 'Onefinity', 'onefinity-woodworker', 'Elite Woodworker', millDetail(838, 838, 163), millProfile({ id: 'onefinity-woodworker', name: 'Onefinity Elite Woodworker', x: 838, y: 838, z: 163, tool: 6.35, feed: 2000, plunge: 400, axes: { x: { motion: 'ballScrew', pitchMm: 16 }, y: { motion: 'ballScrew', pitchMm: 16 }, z: { motion: 'ballScrew', pitchMm: 10 } } })),
    model('onefinity', 'Onefinity', 'onefinity-journeyman', 'Elite Journeyman', millDetail(1245, 838, 163), millProfile({ id: 'onefinity-journeyman', name: 'Onefinity Elite Journeyman', x: 1245, y: 838, z: 163, tool: 6.35, feed: 2000, plunge: 400, axes: { x: { motion: 'ballScrew', pitchMm: 16 }, y: { motion: 'ballScrew', pitchMm: 16 }, z: { motion: 'ballScrew', pitchMm: 10 } } })),
    model('onefinity', 'Onefinity', 'onefinity-foreman', 'Elite Foreman', millDetail(1245, 1248, 163), millProfile({ id: 'onefinity-foreman', name: 'Onefinity Elite Foreman', x: 1245, y: 1248, z: 163, tool: 6.35, feed: 2000, plunge: 400, axes: { x: { motion: 'ballScrew', pitchMm: 16 }, y: { motion: 'ballScrew', pitchMm: 16 }, z: { motion: 'ballScrew', pitchMm: 10 } } })),
  ]),
  brand('genmitsu', 'Genmitsu', [
    model('genmitsu', 'Genmitsu', 'genmitsu-3018-pro', '3018-PRO', millDetail(300, 180, 45), millProfile({ id: 'genmitsu-3018-pro', name: 'Genmitsu 3018-PRO', x: 300, y: 180, z: 45, feed: 800, plunge: 200, axes: millLeads })),
    model('genmitsu', 'Genmitsu', 'genmitsu-4040-pro', '4040-PRO', millDetail(400, 400, 78), millProfile({ id: 'genmitsu-4040-pro', name: 'Genmitsu 4040-PRO', x: 400, y: 400, z: 78, feed: 1000, plunge: 200, axes: { x: { motion: 'leadScrew', pitchMm: 4 }, y: { motion: 'leadScrew', pitchMm: 4 }, z: { motion: 'leadScrew', pitchMm: 4 } } })),
  ]),
  brand('sienci', 'Sienci', [
    model('sienci', 'Sienci', 'sienci-longmill-30', 'LongMill 30×30', millDetail(762, 813, 114), millProfile({ id: 'sienci-longmill-30', name: 'Sienci LongMill 30×30', x: 762, y: 813, z: 114, feed: 1200, plunge: 250, axes: millLeads })),
    model('sienci', 'Sienci', 'sienci-longmill-48', 'LongMill 48×30', millDetail(1219, 813, 114), millProfile({ id: 'sienci-longmill-48', name: 'Sienci LongMill 48×30', x: 1219, y: 813, z: 114, feed: 1200, plunge: 250, axes: millLeads })),
  ]),
  brand('inventables', 'Inventables', [
    model('inventables', 'Inventables', 'inventables-x-carve', 'X-Carve', millDetail(750, 750, 65), millProfile({ id: 'inventables-x-carve', name: 'Inventables X-Carve', x: 750, y: 750, z: 65, feed: 1000, plunge: 250, axes: millBelts })),
    model('inventables', 'Inventables', 'inventables-x-carve-pro-4x4', 'X-Carve Pro 4×4', millDetail(1219, 1219, 102), millProfile({ id: 'inventables-x-carve-pro-4x4', name: 'Inventables X-Carve Pro 4×4', x: 1219, y: 1219, z: 102, tool: 6.35, feed: 1800, plunge: 350, axes: millBalls })),
  ]),
  brand('makera', 'Makera', [
    model('makera', 'Makera', 'makera-carvera', 'Carvera', millDetail(360, 240, 140), millProfile({ id: 'makera-carvera', name: 'Makera Carvera', x: 360, y: 240, z: 140, tool: 3.175, feed: 800, plunge: 180, axes: millLeads })),
  ]),
  brand('tormach', 'Tormach', [
    model('tormach', 'Tormach', 'tormach-pcnc-440', 'PCNC 440', millDetail(254, 159, 254), millProfile({ id: 'tormach-pcnc-440', name: 'Tormach PCNC 440', x: 254, y: 159, z: 254, tool: 6.35, stepdown: 0.5, feed: 500, plunge: 120, axes: millBalls })),
  ]),
];

const laserBrands: CatalogBrand[] = [
  brand('xtool', 'xTool', [
    model('xtool', 'xTool', 'xtool-d1-pro', 'D1 Pro', laserDetail(432, 406, 50), laserProfile({ id: 'xtool-d1-pro', name: 'xTool D1 Pro', x: 432, y: 406, z: 50, power: 700, speed: 3000 })),
    model('xtool', 'xTool', 'xtool-s1', 'S1', laserDetail(498, 319, 42), laserProfile({ id: 'xtool-s1', name: 'xTool S1', x: 498, y: 319, z: 42, power: 800, speed: 6000 })),
    model('xtool', 'xTool', 'xtool-f1', 'F1', laserDetail(115, 115, 50), laserProfile({ id: 'xtool-f1', name: 'xTool F1', x: 115, y: 115, z: 50, power: 600, speed: 4000 })),
    model('xtool', 'xTool', 'xtool-p2', 'P2', laserDetail(600, 305, 64), laserProfile({ id: 'xtool-p2', name: 'xTool P2', x: 600, y: 305, z: 64, power: 800, speed: 4000 })),
    model('xtool', 'xTool', 'xtool-m1', 'M1', laserDetail(385, 300, 40), laserProfile({ id: 'xtool-m1', name: 'xTool M1', x: 385, y: 300, z: 40, power: 700, speed: 2500 })),
  ]),
  brand('glowforge', 'Glowforge', [
    model('glowforge', 'Glowforge', 'glowforge-plus', 'Plus', laserDetail(495, 279, 50), laserProfile({ id: 'glowforge-plus', name: 'Glowforge Plus', x: 495, y: 279, z: 50, power: 800, speed: 2000 })),
    model('glowforge', 'Glowforge', 'glowforge-pro', 'Pro', laserDetail(495, 279, 50), laserProfile({ id: 'glowforge-pro', name: 'Glowforge Pro', x: 495, y: 279, z: 50, power: 850, speed: 2500 })),
    model('glowforge', 'Glowforge', 'glowforge-aura', 'Aura', laserDetail(305, 305, 40), laserProfile({ id: 'glowforge-aura', name: 'Glowforge Aura', x: 305, y: 305, z: 40, power: 700, speed: 1800 })),
  ]),
  brand('ortur', 'Ortur', [
    model('ortur', 'Ortur', 'ortur-laser-master-3', 'Laser Master 3', laserDetail(400, 400, 50), laserProfile({ id: 'ortur-laser-master-3', name: 'Ortur Laser Master 3', x: 400, y: 400, z: 50, power: 700, speed: 3000 })),
  ]),
  brand('atomstack', 'Atomstack', [
    model('atomstack', 'Atomstack', 'atomstack-a24-pro', 'A24 Pro', laserDetail(365, 305, 50), laserProfile({ id: 'atomstack-a24-pro', name: 'Atomstack A24 Pro', x: 365, y: 305, z: 50, power: 750, speed: 3000 })),
    model('atomstack', 'Atomstack', 'atomstack-x20-pro', 'X20 Pro', laserDetail(400, 365, 50), laserProfile({ id: 'atomstack-x20-pro', name: 'Atomstack X20 Pro', x: 400, y: 365, z: 50, power: 750, speed: 3000 })),
  ]),
  brand('creality', 'Creality', [
    model('creality', 'Creality', 'creality-falcon-2', 'Falcon 2', laserDetail(400, 415, 50), laserProfile({ id: 'creality-falcon-2', name: 'Creality Falcon 2', x: 400, y: 415, z: 50, power: 750, speed: 3000 })),
    model('creality', 'Creality', 'creality-falcon-a1', 'Falcon A1', laserDetail(305, 381, 40), laserProfile({ id: 'creality-falcon-a1', name: 'Creality Falcon A1', x: 305, y: 381, z: 40, power: 700, speed: 2500 })),
  ]),
  brand('sculpfun', 'Sculpfun', [
    model('sculpfun', 'Sculpfun', 'sculpfun-s30-pro', 'S30 Pro', laserDetail(370, 360, 50), laserProfile({ id: 'sculpfun-s30-pro', name: 'Sculpfun S30 Pro', x: 370, y: 360, z: 50, power: 700, speed: 2500 })),
  ]),
  brand('longer', 'LONGER', [
    model('longer', 'LONGER', 'longer-ray5', 'Ray5', laserDetail(400, 400, 50), laserProfile({ id: 'longer-ray5', name: 'LONGER Ray5', x: 400, y: 400, z: 50, power: 700, speed: 2500 })),
  ]),
  brand('snapmaker', 'Snapmaker', [
    model('snapmaker', 'Snapmaker', 'snapmaker-2-a350-laser', '2.0 A350', laserDetail(320, 350, 50), laserProfile({ id: 'snapmaker-2-a350-laser', name: 'Snapmaker 2.0 A350', x: 320, y: 350, z: 50, power: 700, speed: 1800 })),
  ]),
  brand('omtech', 'OMTech', [
    model('omtech', 'OMTech', 'omtech-50w', '50W CO2', laserDetail(500, 300, 50), laserProfile({ id: 'omtech-50w', name: 'OMTech 50W', x: 500, y: 300, z: 50, power: 800, speed: 2000 })),
  ]),
  brand('thunder-laser', 'Thunder Laser', [
    model('thunder-laser', 'Thunder Laser', 'thunder-nova-24', 'Nova 24', laserDetail(610, 406, 50), laserProfile({ id: 'thunder-nova-24', name: 'Thunder Laser Nova 24', x: 610, y: 406, z: 50, power: 800, speed: 2500 })),
  ]),
];

const catalogByJob: Record<CatalogJob, CatalogBrand[]> = {
  filament: filamentBrands,
  resin: resinBrands,
  mill: millBrands,
  laser: laserBrands,
};

const catalogModels: CatalogModel[] = [...filamentBrands, ...resinBrands, ...millBrands, ...laserBrands].flatMap(
  (item) => item.models,
);

const catalogById = new Map(catalogModels.map((item) => [item.id, item]));

export function brandsForJob(job: CatalogJob): CatalogBrand[] {
  return catalogByJob[job];
}

export function brandForJob(job: CatalogJob, brandId: string): CatalogBrand | undefined {
  return catalogByJob[job].find((item) => item.id === brandId);
}

export function catalogModel(id: string): CatalogModel | undefined {
  return catalogById.get(id);
}

export function catalogProfile(id: string): PrinterProfile | undefined {
  if (id === tallGantryProfile.id) return tallGantryProfile;
  return catalogById.get(id)?.profile;
}

export function catalogModelsForJob(job: CatalogJob): CatalogModel[] {
  return catalogByJob[job].flatMap((item) => item.models);
}

export const customBrandId = 'custom';
export const customMachineId = 'custom';
