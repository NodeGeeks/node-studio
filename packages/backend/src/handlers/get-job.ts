import { notImplemented, type HttpApiEvent, type HttpApiResult } from './http';

/** GET /v1/design/jobs/{jobId} */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  return notImplemented('GET /v1/design/jobs/{jobId}', {
    jobId: event.pathParameters?.jobId ?? null,
    requestId: event.requestContext?.requestId ?? null,
  });
}
