import type { ZodError } from 'zod';
import type { DesignChatStreamEvent } from '@nodestudio/shared';

/** Minimal HTTP API (payload format 2.0) event used by the design Lambdas. */
export interface HttpApiEvent {
  routeKey?: string;
  body?: string | null;
  isBase64Encoded?: boolean;
  pathParameters?: Record<string, string | undefined> | null;
  requestContext?: {
    requestId?: string;
    http?: { method?: string };
    authorizer?: {
      jwt?: {
        claims?: Record<string, string | undefined>;
      };
    };
  };
}

export interface HttpApiResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const USER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export function jsonResult(statusCode: number, body: unknown): HttpApiResult {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function sseResult(events: readonly DesignChatStreamEvent[]): HttpApiResult {
  return {
    statusCode: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
    },
    body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
  };
}

export function readJsonBody(event: HttpApiEvent): { ok: true; value: unknown } | { ok: false; result: HttpApiResult } {
  if (event.body === undefined || event.body === null || event.body === '') {
    return { ok: false, result: jsonResult(400, { error: 'ValidationError', message: 'Request body is required.' }) };
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, result: jsonResult(400, { error: 'ValidationError', message: 'Request body must be JSON.' }) };
  }
}

export function validationError(error: ZodError): HttpApiResult {
  return jsonResult(400, {
    error: 'ValidationError',
    message: 'Request body does not match the design API contract.',
    issues: error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    })),
  });
}

/** Cognito `sub` from an HTTP API JWT authorizer, or `anonymous` when the event has none. */
export function userIdFromEvent(event: HttpApiEvent): string {
  const sub = event.requestContext?.authorizer?.jwt?.claims?.sub;
  if (sub && sub.length <= 128 && USER_ID.test(sub)) return sub;
  return 'anonymous';
}

export function publicErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim().slice(0, 500);
  }
  return 'The model request failed.';
}
