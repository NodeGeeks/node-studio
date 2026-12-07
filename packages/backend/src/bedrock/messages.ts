import type { ContentBlock, ConverseStreamOutput, Message } from '@aws-sdk/client-bedrock-runtime';
import type { ChatMessage, InlineReferenceImage } from '@nodestudio/shared';
import { formatFromContentType, ImageLoadError, type ImageLoader } from '../images/image-loader.js';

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
      content: await userContent(message.content, message.imageKeys, loader, message.images),
    });
  }
  return bedrock;
}

export function withoutInlineImages(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    const stored: ChatMessage = { role: message.role, content: message.content };
    if (message.imageKeys && message.imageKeys.length > 0) stored.imageKeys = [...message.imageKeys];
    return stored;
  });
}

function inlineBlocks(images: readonly InlineReferenceImage[] | undefined): ContentBlock[] {
  const blocks: ContentBlock[] = [];
  for (const image of images ?? []) {
    const format = formatFromContentType(image.contentType);
    if (!format) throw new ImageLoadError('Reference image must be png, jpeg, gif, or webp.');
    const bytes = decodeBase64(image.dataBase64);
    blocks.push({ image: { format, source: { bytes } } });
  }
  return blocks;
}

function decodeBase64(value: string): Uint8Array {
  const cleaned = value.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) {
    throw new ImageLoadError('Reference image was not valid base64.');
  }
  const bytes = Uint8Array.from(Buffer.from(cleaned, 'base64'));
  if (bytes.length === 0) throw new ImageLoadError('Reference image was empty.');
  return bytes;
}

export async function userContent(
  text: string,
  imageKeys: readonly string[] | undefined,
  loader: ImageLoader | undefined,
  inlineImages?: readonly InlineReferenceImage[],
): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = inlineBlocks(inlineImages);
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
      if (message.images && message.images.length > 0 && !previous.images) {
        previous.images = message.images.slice(0, 1);
      }
      continue;
    }
    result.push({
      role: message.role,
      content: message.content,
      ...(message.imageKeys ? { imageKeys: [...message.imageKeys] } : {}),
      ...(message.images && message.images.length > 0 ? { images: message.images.slice(0, 1) } : {}),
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
  if (leftKeys.length !== rightKeys.length || leftKeys.some((key, index) => key !== rightKeys[index])) return false;
  const leftImages = left.images ?? [];
  const rightImages = right.images ?? [];
  return (
    leftImages.length === rightImages.length &&
    leftImages.every(
      (image, index) =>
        image.contentType === rightImages[index]?.contentType && image.dataBase64 === rightImages[index]?.dataBase64,
    )
  );
}
