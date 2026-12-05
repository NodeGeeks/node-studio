import { notImplemented, type HttpApiEvent, type HttpApiResult } from './http';

/** POST /v1/design/chat */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  return notImplemented('POST /v1/design/chat', {
    routeKey: event.routeKey ?? null,
    requestId: event.requestContext?.requestId ?? null,
  });
}
