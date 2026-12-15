import {
  nodeGraphSchema,
  printerProfileSchema,
  resourceIdSchema,
  type NodeGraph,
  type PrinterProfile,
} from '@nodestudio/shared';
import { z } from 'zod';

const plateModelSchema = z
  .object({
    id: resourceIdSchema,
    name: z.string().trim().min(1).max(120),
    graph: nodeGraphSchema,
    offsetMm: z
      .object({
        x: z.number().finite(),
        y: z.number().finite(),
      })
      .strict(),
    rotationZDeg: z.number().finite().min(-3600).max(3600).default(0),
    uniformScale: z.number().finite().positive().max(20).default(1),
    stlBase64: z.string().min(1).max(12_000_000).optional(),
  })
  .strict();

export const projectFileSchema = z
  .object({
    format: z.literal('nodestudio'),
    version: z.literal(1),
    printerProfile: printerProfileSchema,
    graph: nodeGraphSchema,
    models: z.array(plateModelSchema).max(32).optional(),
  })
  .strict();

export type ProjectFile = z.infer<typeof projectFileSchema>;

export function serializeProject(project: {
  printerProfile: PrinterProfile;
  graph: NodeGraph;
  models?: Array<z.input<typeof plateModelSchema>>;
}): string {
  return JSON.stringify(
    projectFileSchema.parse({
      format: 'nodestudio',
      version: 1,
      printerProfile: project.printerProfile,
      graph: project.graph,
      ...(project.models ? { models: project.models } : {}),
    }),
    null,
    2,
  );
}

export function parseProject(contents: string): ProjectFile {
  return projectFileSchema.parse(JSON.parse(contents));
}
