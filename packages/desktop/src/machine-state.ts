import { z } from 'zod';
import { parseLibrary, seedLibrary, type ProfileLibrary } from './profiles.js';

export interface PrinterLink {
  host: string;
  port: number;
  cameraUrl: string;
}

export interface MachineState {
  version: 1;
  library: ProfileLibrary;
  link: PrinterLink;
}

const linkSchema = z
  .object({
    host: z.string().max(253),
    port: z.number().int().min(1).max(65_535),
    cameraUrl: z.string().max(2_048),
  })
  .strict();

export function defaultPrinterLink(): PrinterLink {
  return { host: '', port: 7125, cameraUrl: '' };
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
    link: link.success ? link.data : defaultPrinterLink(),
  };
}

export function serializeMachineState(state: MachineState): string {
  return JSON.stringify({ version: 1, library: state.library, link: state.link });
}
