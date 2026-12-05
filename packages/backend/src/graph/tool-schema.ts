import type { DocumentType } from '@smithy/types';
import type { ToolConfiguration } from '@aws-sdk/client-bedrock-runtime';
import { nodeGraphSchema } from '@nodestudio/shared';
import { zodToJsonSchema } from 'zod-to-json-schema';

export const NODE_GRAPH_TOOL_NAME = 'emit_node_graph';

let cachedSchema: DocumentType | undefined;

/**
 * JSON Schema for the NodeGraph tool. Bedrock structured output / tool use
 * is constrained to this schema; the handler still parses the result with Zod.
 */
export function nodeGraphToolSchema(): DocumentType {
  if (cachedSchema) return cachedSchema;
  const generated = zodToJsonSchema(nodeGraphSchema, {
    target: 'jsonSchema7',
    $refStrategy: 'none',
  });
  if (!generated || typeof generated !== 'object' || Array.isArray(generated)) {
    throw new Error('NodeGraph tool schema must be a JSON object.');
  }
  const schema: Record<string, unknown> = { ...generated };
  delete schema.$schema;
  if (schema.type !== 'object') {
    throw new Error('NodeGraph tool schema must be type object.');
  }
  cachedSchema = schema as DocumentType;
  return cachedSchema;
}

export function nodeGraphToolConfig(): ToolConfiguration {
  return {
    tools: [
      {
        toolSpec: {
          name: NODE_GRAPH_TOOL_NAME,
          description:
            'Emit the printer-bounded NodeStudio procedural node graph. Dimensions are millimetres and must satisfy the system prompt.',
          inputSchema: { json: nodeGraphToolSchema() },
          strict: true,
        },
      },
    ],
    toolChoice: { tool: { name: NODE_GRAPH_TOOL_NAME } },
  };
}
