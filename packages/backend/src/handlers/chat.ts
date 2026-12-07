import { ConverseStreamCommand } from '@aws-sdk/client-bedrock-runtime';
import { designChatRequestSchema, designChatStreamEventSchema, type DesignChatStreamEvent } from '@nodestudio/shared';
import { mergeHistory, streamFailureMessage, textDelta, toBedrockMessages, withoutInlineImages } from '../bedrock/messages.js';
import { ImageLoadError } from '../images/image-loader.js';
import { buildSystemPrompt } from '../prompt/system-prompt.js';
import { allocateId, defaultRuntime, timestamp, type DesignRuntime } from '../runtime.js';
import { sessionRecord } from '../store/design-store.js';
import { jsonResult, publicErrorMessage, readJsonBody, sseResult, userIdFromEvent, validationError, type HttpApiEvent, type HttpApiResult } from './http.js';

/**
 * POST /v1/design/chat.
 * Consumes Bedrock `ConverseStream` and returns an SSE body. The HTTP API
 * integration delivers that body to the client. The Bedrock client is injectable
 * so tests do not call AWS.
 */
export async function handleChat(event: HttpApiEvent, runtime: DesignRuntime): Promise<HttpApiResult> {
  const body = readJsonBody(event);
  if (!body.ok) return body.result;

  const request = designChatRequestSchema.safeParse(body.value);
  if (!request.success) return validationError(request.error);

  const userId = userIdFromEvent(event);
  const sessionId = request.data.sessionId ?? allocateId(runtime, 'session');
  let history = request.data.messages;
  if (runtime.store && request.data.sessionId) {
    const existing = await runtime.store.getSession(userId, request.data.sessionId);
    if (existing) history = mergeHistory(existing.messages, request.data.messages);
  }

  let messages;
  try {
    messages = await toBedrockMessages(history, runtime.imageLoader);
  } catch (error) {
    if (error instanceof ImageLoadError) {
      return jsonResult(400, { error: 'ImageError', message: error.message });
    }
    throw error;
  }

  let response;
  try {
    response = await runtime.bedrock.send(
      new ConverseStreamCommand({
        modelId: runtime.chatModelId,
        system: [{ text: buildSystemPrompt(request.data.printerProfile) }],
        messages,
        inferenceConfig: { maxTokens: runtime.maxTokens },
      }),
    );
  } catch (error) {
    console.error('Bedrock ConverseStream failed', error instanceof Error ? error.name : 'UnknownError');
    return jsonResult(502, { error: 'BedrockError', message: publicErrorMessage(error) });
  }

  const events: DesignChatStreamEvent[] = [{ type: 'session', sessionId }];
  let assistant = '';
  try {
    for await (const chunk of response.stream ?? []) {
      const failure = streamFailureMessage(chunk);
      if (failure) {
        events.push({ type: 'error', message: failure.slice(0, 4_000) });
        return sseResult(events.map((event) => designChatStreamEventSchema.parse(event)));
      }
      const text = textDelta(chunk);
      if (!text) continue;
      assistant += text;
      events.push({ type: 'token', text });
    }
  } catch (error) {
    console.error('Bedrock stream read failed', error instanceof Error ? error.name : 'UnknownError');
    events.push({ type: 'error', message: publicErrorMessage(error).slice(0, 4_000) });
    return sseResult(events.map((event) => designChatStreamEventSchema.parse(event)));
  }

  const reply = assistant.trim();
  if (reply.length > 0 && runtime.store) {
    const messagesToStore = withoutInlineImages(
      mergeHistory(history, [{ role: 'assistant', content: reply.slice(0, 32_000) }]),
    );
    await runtime.store.putSession(
      sessionRecord({
        userId,
        sessionId,
        printerProfile: request.data.printerProfile,
        messages: messagesToStore,
        updatedAt: timestamp(runtime),
      }),
    );
  }

  events.push({ type: 'done', sessionId });
  return sseResult(events.map((event) => designChatStreamEventSchema.parse(event)));
}

/** Lambda entry wired by the CDK stack. */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  return handleChat(event, defaultRuntime());
}
