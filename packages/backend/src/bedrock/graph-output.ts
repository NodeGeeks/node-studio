import type { ConverseCommandOutput } from '@aws-sdk/client-bedrock-runtime';
import { NODE_GRAPH_TOOL_NAME } from '../graph/tool-schema.js';

/** Pull the NodeGraph document out of a Converse tool-use response. */
export function extractNodeGraphInput(response: ConverseCommandOutput): unknown {
  const content = response.output?.message?.content ?? [];
  for (const block of content) {
    if (!('toolUse' in block) || block.toolUse?.input === undefined) continue;
    if (!block.toolUse.name || block.toolUse.name === NODE_GRAPH_TOOL_NAME) {
      return block.toolUse.input;
    }
  }

  for (const block of content) {
    if (!('text' in block) || typeof block.text !== 'string') continue;
    const start = block.text.indexOf('{');
    const end = block.text.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      return JSON.parse(block.text.slice(start, end + 1)) as unknown;
    } catch {
      // The next text block may still hold the graph.
    }
  }

  return undefined;
}
