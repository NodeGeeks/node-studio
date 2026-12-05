import type { ContentBlock, ConverseStreamOutput, Message } from '@aws-sdk/client-bedrock-runtime';
import type { ChatMessage } from '@nodestudio/shared';
import { ImageLoadError, type ImageLoader } from '../images/image-loader.js';

const MESSAGE_LIMIT = 100;
const TEXT_LIMIT = 32_000;

export function mergeHistory(stored: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  const prefixMatches = stored.every((message, index) => {
    const next = incoming[index];
    return next !== undefined && sameMessage(message, next);
  });
  const combined = prefixMatches ? [...incoming] : [...stored, ...incoming];
  return normalizeTurns(combined).slice(-MESSAGE_LIMIT);
}

/** Bedrock converse messages. User turns may carry image blocks; assistant turns are text. */
export async function toBedrockMessages(messages: readonly ChatMessage[], loader?: ImageLoader): Promise<Message[]> {
  const turns = normalizeTurns(messages);
  const bedrock: Message[] = [];
  for (const message of turns) {
    if (message.role === 'assistant') {
      bedrock.push({ role: 'assistant', content: [{ text: message.content }] });
      continue;
    }
    bedrock.push({
      role: 'user',
      content: await userContent(message.content, message.imageKeys, loader),
    });
  }
  return bedrock;
}

export async function userContent(
  text: string,
  imageKeys: readonly string[] | undefined,
  loader: ImageLoader | undefined,
): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = [];
  for (const key of imageKeys ?? []) {
    if (!loader) {
      throw new ImageLoadError('Image attachments require an image loader.');
    }
    const image = await loader.load(key);
    blocks.push({
      image: {
        format: image.format,
        source: { bytes: image.bytes },
      },
    });
  }
  blocks.push({ text });
  return blocks;
}

export function textDelta(event: ConverseStreamOutput): string | undefined {
  const delta = event.contentBlockDelta?.delta;
  if (delta && 'text' in delta && delta.text) return delta.text;
  return undefined;
}

export function streamFailureMessage(event: ConverseStreamOutput): string | undefined {
  const failure =
    event.internalServerException ??
    event.modelStreamErrorException ??
    event.validationException ??
    event.throttlingException ??
    event.serviceUnavailableException;
  if (!failure) return undefined;
  return failure.message || failure.name || 'The model stream failed.';
}

function normalizeTurns(messages: readonly ChatMessage[]): ChatMessage[] {
  const result: ChatMessage[] = [];
  for (const message of messages) {
    const previous = result[result.length - 1];
    if (previous && previous.role === message.role) {
      previous.content = `${previous.content}\n${message.content}`.slice(0, TEXT_LIMIT);
      if (message.imageKeys && message.imageKeys.length > 0) {
        previous.imageKeys = [...(previous.imageKeys ?? []), ...message.imageKeys].slice(0, 8);
      }
      continue;
    }
    result.push({
      role: message.role,
      content: message.content,
      ...(message.imageKeys ? { imageKeys: [...message.imageKeys] } : {}),
    });
  }

  const first = result[0];
  if (first && first.role === 'assistant') {
    result.unshift({ role: 'user', content: 'Continue the design conversation.' });
  }
  return result;
}

function sameMessage(left: ChatMessage, right: ChatMessage): boolean {
  if (left.role !== right.role || left.content !== right.content) return false;
  const leftKeys = left.imageKeys ?? [];
  const rightKeys = right.imageKeys ?? [];
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index]);
}
