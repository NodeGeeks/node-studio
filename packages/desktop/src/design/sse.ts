import { designChatStreamEventSchema, type DesignChatStreamEvent } from '@nodestudio/shared';

/** Split a `text/event-stream` buffer into schema-valid chat events, keeping a partial tail. */
export function parseSseChunk(buffer: string): { events: DesignChatStreamEvent[]; rest: string } {
  const normalized = buffer.replaceAll('\r\n', '\n');
  const parts = normalized.split('\n\n');
  const rest = parts.pop() ?? '';
  const events: DesignChatStreamEvent[] = [];
  for (const part of parts) {
    const data = part
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice('data:'.length).trim())
      .join('\n');
    if (!data) continue;
    events.push(designChatStreamEventSchema.parse(JSON.parse(data) as unknown));
  }
  return { events, rest };
}
