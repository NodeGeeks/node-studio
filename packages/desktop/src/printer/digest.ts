import { createHash, randomBytes } from 'node:crypto';

export interface DigestChallenge {
  realm: string;
  nonce: string;
  qop: string | null;
  opaque: string | null;
  algorithm: string;
}

function md5(value: string): string {
  return createHash('md5').update(value).digest('hex');
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) return trimmed.slice(1, -1);
  return trimmed;
}

/** Parse a Digest challenge. Basic and missing challenges are rejected. */
export function parseDigestChallenge(header: string | null): DigestChallenge | null {
  if (!header) return null;
  const start = header.search(/digest\s/i);
  if (start < 0) return null;
  const fields = new Map<string, string>();
  const body = header.slice(start).replace(/^digest\s+/i, '');
  const pattern = /([a-zA-Z0-9_-]+)=("(?:\\.|[^"])*"|[^,\s]+)/g;
  for (const match of body.matchAll(pattern)) {
    const key = match[1]?.toLowerCase();
    const raw = match[2];
    if (!key || raw === undefined) continue;
    fields.set(key, unquote(raw));
  }
  const realm = fields.get('realm');
  const nonce = fields.get('nonce');
  if (!realm || !nonce) return null;
  const qopRaw = fields.get('qop') ?? null;
  const qop = qopRaw?.split(',').map((item) => item.trim()).includes('auth') ? 'auth' : qopRaw;
  return {
    realm,
    nonce,
    qop,
    opaque: fields.get('opaque') ?? null,
    algorithm: (fields.get('algorithm') ?? 'MD5').toUpperCase(),
  };
}

export function digestAuthorization(input: {
  username: string;
  password: string;
  method: string;
  uri: string;
  challenge: DigestChallenge;
  nc?: string;
  cnonce?: string;
}): string {
  const algorithm = input.challenge.algorithm === 'MD5-SESS' ? 'MD5-sess' : 'MD5';
  const ha1Base = md5(`${input.username}:${input.challenge.realm}:${input.password}`);
  const cnonce = input.cnonce ?? randomBytes(8).toString('hex');
  const nc = input.nc ?? '00000001';
  const ha1 = input.challenge.algorithm === 'MD5-SESS' ? md5(`${ha1Base}:${input.challenge.nonce}:${cnonce}`) : ha1Base;
  const ha2 = md5(`${input.method.toUpperCase()}:${input.uri}`);
  const response = input.challenge.qop
    ? md5(`${ha1}:${input.challenge.nonce}:${nc}:${cnonce}:${input.challenge.qop}:${ha2}`)
    : md5(`${ha1}:${input.challenge.nonce}:${ha2}`);
  const parts = [
    `username="${input.username}"`,
    `realm="${input.challenge.realm}"`,
    `nonce="${input.challenge.nonce}"`,
    `uri="${input.uri}"`,
    `response="${response}"`,
    `algorithm=${algorithm}`,
  ];
  if (input.challenge.qop) {
    parts.push(`qop=${input.challenge.qop}`, `nc=${nc}`, `cnonce="${cnonce}"`);
  }
  if (input.challenge.opaque) parts.push(`opaque="${input.challenge.opaque}"`);
  return `Digest ${parts.join(', ')}`;
}

function requestUri(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

/**
 * Fetch with HTTP Digest. The first response may be 401; a second request
 * carries the digest. Credentials stay in the Authorization header.
 */
export async function digestFetch(
  url: string,
  init: RequestInit,
  username: string,
  password: string,
  fetchImpl: typeof fetch,
): Promise<Response> {
  const first = await fetchImpl(url, init);
  if (first.status !== 401) return first;
  const challenge = parseDigestChallenge(first.headers.get('www-authenticate'));
  if (!challenge || !username) return first;
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  headers.set(
    'authorization',
    digestAuthorization({
      username,
      password,
      method,
      uri: requestUri(url),
      challenge,
    }),
  );
  return fetchImpl(url, { ...init, headers });
}
