import { nodeGraphSchema, printerProfileSchema, type NodeGraph, type PrinterProfile } from '@nodestudio/shared';
import { z } from 'zod';

export const projectFileSchema = z
  .object({
    format: z.literal('nodestudio'),
    version: z.literal(1),
    printerProfile: printerProfileSchema,
    graph: nodeGraphSchema,
  })
  .strict();

export type ProjectFile = z.infer<typeof projectFileSchema>;

export function serializeProject(project: {
  printerProfile: PrinterProfile;
  graph: NodeGraph;
}): string {
  return JSON.stringify(
    projectFileSchema.parse({
      format: 'nodestudio',
      version: 1,
      printerProfile: project.printerProfile,
      graph: project.graph,
    }),
    null,
    2,
  );
}

export function parseProject(contents: string): ProjectFile {
  return projectFileSchema.parse(JSON.parse(contents));
}
