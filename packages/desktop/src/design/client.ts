import {
  apiRoutes,
  designGenerateResponseSchema,
  type DesignChatRequest,
  type DesignChatStreamEvent,
  type DesignGenerateRequest,
  type DesignGenerateResponse,
} from '@nodestudio/shared';
import { apiUrl } from '../auth/config.js';
import { mockChatEvents, mockGenerate } from './mock.js';
import { parseSseChunk } from './sse.js';

export interface DesignClient {
  mode: 'mock' | 'live';
  streamChat(
    request: DesignChatRequest,
    onEvent: (event: DesignChatStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<void>;
  generate(request: DesignGenerateRequest, signal?: AbortSignal): Promise<DesignGenerateResponse>;
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === 'string' && body.message.trim().length > 0) return body.message.trim();
  } catch {
    // The status line is enough when the body is not the API error shape.
  }
  return `Design API returned ${response.status}.`;
}

/**
 * Chat and generate client.
 * `mock` never calls the network. `live` sends the Cognito ID token as a bearer token.
 */
export function createDesignClient(options: {
  mode: 'mock' | 'live';
  apiEndpointUrl?: string;
  getIdToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}): DesignClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  return {
    mode: options.mode,
    async streamChat(request, onEvent, signal) {
      if (options.mode === 'mock') {
        for (const event of mockChatEvents(request)) {
          if (signal?.aborted) throw new DOMException('The request was aborted.', 'AbortError');
          onEvent(event);
          await sleep(12);
        }
        return;
      }
      const endpoint = options.apiEndpointUrl;
      const token = await options.getIdToken?.();
      if (!endpoint || !token) throw new Error('Sign in before using the design API, or turn on the local bypass.');
      const response = await fetchImpl(apiUrl(endpoint, apiRoutes.designChat.path), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
        signal,
      });
      if (!response.ok) throw new Error(await readError(response));
      const reader = response.body?.getReader();
      if (!reader) throw new Error('The design API did not return a stream.');
      const decoder = new TextDecoder();
      let pending = '';
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        pending += decoder.decode(chunk.value, { stream: true });
        const parsed = parseSseChunk(pending);
        pending = parsed.rest;
        for (const event of parsed.events) {
          onEvent(event);
          if (event.type === 'error') throw new Error(event.message);
        }
      }
    },
    async generate(request, signal) {
      if (options.mode === 'mock') {
        await sleep(16);
        return mockGenerate(request);
      }
      const endpoint = options.apiEndpointUrl;
      const token = await options.getIdToken?.();
      if (!endpoint || !token) throw new Error('Sign in before using the design API, or turn on the local bypass.');
      const response = await fetchImpl(apiUrl(endpoint, apiRoutes.designGenerate.path), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(request),
        signal,
      });
      if (!response.ok) throw new Error(await readError(response));
      return designGenerateResponseSchema.parse(await response.json());
    },
  };
}
