/** Minimal HTTP API (payload format 2.0) types so the stubs compile without extra dependencies. */

export interface HttpApiEvent {
  routeKey?: string;
  body?: string | null;
  pathParameters?: Record<string, string | undefined> | null;
  requestContext?: {
    requestId?: string;
  };
}

export interface HttpApiResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

/** Phase 2 placeholder. Bedrock is intentionally not called. */
export function notImplemented(route: string, detail: Record<string, string | null>): HttpApiResult {
  return {
    statusCode: 501,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      error: 'NotImplemented',
      message: `${route} is not implemented. This Phase 2 stub does not call Bedrock.`,
      ...detail,
    }),
  };
}
