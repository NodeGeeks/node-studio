import { z } from 'zod';
import { isMakerJob, jobFromKinematics, type MakerJob } from './job.js';
import { activeProfile, parseLibrary, seedLibrary, type ProfileLibrary } from './profiles.js';
import { defaultPort, isPrinterProtocol, type PrinterProtocol } from './printer/types.js';
import { parseThemeChoice, type ThemeChoice } from './theme.js';
import {
  defaultFilamentSupports,
  parseFilamentSupports,
  type FilamentSupportSettings,
} from './slicer/filament-supports.js';

export interface PrinterLink {
  protocol: PrinterProtocol;
  host: string;
  port: number;
  cameraUrl: string;
  apiKey: string;
  username: string;
  serial: string;
}

export interface MachineState {
  version: 1;
  library: ProfileLibrary;
  link: PrinterLink;
  /** Null until the first-open job is chosen. */
  job: MakerJob | null;
  advanced: boolean;
  graphOpen: boolean;
  customMachine: boolean;
  theme: ThemeChoice;
  filamentSupports: FilamentSupportSettings;
  /** Null until the current terms version is accepted. */
  termsAcceptedVersion: string | null;
}

const linkSchema = z
  .object({
    protocol: z.string().optional(),
    host: z.string().max(253),
    port: z.number().int().min(1).max(65_535),
    cameraUrl: z.string().max(2_048),
    apiKey: z.string().max(256).optional(),
    username: z.string().max(128).optional(),
    serial: z.string().max(64).optional(),
  })
  .strict();

export function defaultPrinterLink(): PrinterLink {
  return { protocol: 'moonraker', host: '', port: 7125, cameraUrl: '', apiKey: '', username: '', serial: '' };
}

function linkFromSaved(value: z.infer<typeof linkSchema>): PrinterLink {
  const protocol = isPrinterProtocol(value.protocol) ? value.protocol : 'moonraker';
  return {
    protocol,
    host: value.host,
    port: value.port || defaultPort(protocol),
    cameraUrl: value.cameraUrl,
    apiKey: value.apiKey ?? '',
    username: value.username ?? '',
    serial: value.serial ?? '',
  };
}

export function seedMachineState(): MachineState {
  return {
    version: 1,
    library: seedLibrary(),
    link: defaultPrinterLink(),
    job: null,
    advanced: false,
    graphOpen: false,
    customMachine: false,
    theme: 'system',
    filamentSupports: defaultFilamentSupports(0.4),
    termsAcceptedVersion: null,
  };
}

function parseTermsAcceptedVersion(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= 32 ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function savedFlag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function parseMachineState(raw: unknown): MachineState {
  if (raw === null || raw === undefined || raw === '') return seedMachineState();
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return seedMachineState();
    }
  }
  const record = asRecord(value);
  if (!record) return seedMachineState();
  const link = linkSchema.safeParse(record['link']);
  const library = parseLibrary(record['library']);
  const savedJob = record['job'];
  const job = isMakerJob(savedJob)
    ? savedJob
    : savedJob === null
      ? null
      : record['library']
        ? jobFromKinematics(activeProfile(library).kinematics)
        : null;
  return {
    version: 1,
    library,
    link: link.success ? linkFromSaved(link.data) : defaultPrinterLink(),
    job,
    advanced: savedFlag(record['advanced'], false),
    graphOpen: savedFlag(record['graphOpen'], false),
    customMachine: savedFlag(record['customMachine'], false),
    theme: parseThemeChoice(record['theme']),
    filamentSupports: parseFilamentSupports(
      record['filamentSupports'],
      library.profiles.find((profile) => profile.kinematics === 'FDM')?.nozzleDiameterMm ?? 0.4,
    ),
    termsAcceptedVersion: parseTermsAcceptedVersion(record['termsAcceptedVersion']),
  };
}

export function serializeMachineState(state: MachineState): string {
  return JSON.stringify({
    version: 1,
    library: state.library,
    link: {
      protocol: state.link.protocol,
      host: state.link.host,
      port: state.link.port,
      cameraUrl: state.link.cameraUrl,
      apiKey: state.link.apiKey,
      username: state.link.username,
      serial: state.link.serial,
    },
    job: state.job,
    advanced: state.advanced,
    graphOpen: state.graphOpen,
    customMachine: state.customMachine,
    theme: state.theme,
    filamentSupports: state.filamentSupports,
    termsAcceptedVersion: state.termsAcceptedVersion,
  });
}
