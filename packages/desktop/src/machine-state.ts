import { z } from 'zod';
import { parseLibrary, seedLibrary, type ProfileLibrary } from './profiles.js';
import { defaultPort, isPrinterProtocol, type PrinterProtocol } from './printer/types.js';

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
  return { version: 1, library: seedLibrary(), link: defaultPrinterLink() };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

export function parseMachineState(raw: unknown): MachineState {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return seedMachineState();
    }
  }
  const record = asRecord(value);
  const link = linkSchema.safeParse(record?.['link']);
  return {
    version: 1,
    library: parseLibrary(record?.['library']),
    link: link.success ? linkFromSaved(link.data) : defaultPrinterLink(),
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
  });
}
