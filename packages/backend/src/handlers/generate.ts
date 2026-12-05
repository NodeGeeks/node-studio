import { notImplemented, type HttpApiEvent, type HttpApiResult } from './http';

/** POST /v1/design/generate */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  return notImplemented('POST /v1/design/generate', {
    routeKey: event.routeKey ?? null,
    requestId: event.requestContext?.requestId ?? null,
  });
}
