import { z } from 'zod';

export const storedSessionSchema = z
  .object({
    idToken: z.string().min(1),
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresAtMs: z.number().finite(),
    email: z.string().email().optional(),
  })
  .strict();

export type StoredSession = z.infer<typeof storedSessionSchema>;

const tokenResponseSchema = z
  .object({
    id_token: z.string().min(1),
    access_token: z.string().min(1),
    refresh_token: z.string().min(1).optional(),
    expires_in: z.number().int().positive(),
  })
  .passthrough();

export function tokenNeedsRefresh(expiresAtMs: number, nowMs: number): boolean {
  return nowMs >= expiresAtMs - 60_000;
}

function decodeBase64Url(value: string): string {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4);
  return atob(padded);
}

/** Read the email claim for display. The API gateway, not this decoder, checks the signature. */
export function emailFromIdToken(idToken: string): string | undefined {
  const part = idToken.split('.')[1];
  if (!part) return undefined;
  try {
    const payload = JSON.parse(decodeBase64Url(part)) as unknown;
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
    const email = (payload as Record<string, unknown>)['email'];
    if (typeof email !== 'string') return undefined;
    const parsed = z.string().email().safeParse(email);
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function sessionFromTokenResponse(
  body: unknown,
  nowMs: number,
  previousRefreshToken?: string,
): StoredSession | null {
  const parsed = tokenResponseSchema.safeParse(body);
  if (!parsed.success) return null;
  const refreshToken = parsed.data.refresh_token ?? previousRefreshToken;
  if (!refreshToken) return null;
  const email = emailFromIdToken(parsed.data.id_token);
  return storedSessionSchema.parse({
    idToken: parsed.data.id_token,
    accessToken: parsed.data.access_token,
    refreshToken,
    expiresAtMs: nowMs + parsed.data.expires_in * 1000,
    ...(email ? { email } : {}),
  });
}
