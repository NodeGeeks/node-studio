import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { base64UrlEncode } from './pkce.js';
import { emailFromIdToken, sessionFromTokenResponse, tokenNeedsRefresh } from './session.js';

function fakeJwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(payload)}.sig`;
}

describe('Cognito session', () => {
  it('keeps the ID token, refresh token, and email claim', () => {
    const idToken = fakeJwt({ email: 'user@example.com' });
    const session = sessionFromTokenResponse(
      {
        id_token: idToken,
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        expires_in: 3600,
      },
      1_000,
    );
    assert.ok(session);
    assert.equal(session.email, 'user@example.com');
    assert.equal(session.idToken, idToken);
    assert.equal(session.expiresAtMs, 3_601_000);
    assert.equal(emailFromIdToken(idToken), 'user@example.com');
  });

  it('reuses the previous refresh token and rejects a body without one', () => {
    const idToken = fakeJwt({ sub: 'abc' });
    const refreshed = sessionFromTokenResponse(
      { id_token: idToken, access_token: 'next-access', expires_in: 60 },
      5_000,
      'kept-refresh',
    );
    assert.equal(refreshed?.refreshToken, 'kept-refresh');
    assert.equal(refreshed?.email, undefined);
    assert.equal(sessionFromTokenResponse({ access_token: 'only' }, 0, 'kept-refresh'), null);
  });

  it('refreshes inside the last minute of the token lifetime', () => {
    assert.equal(tokenNeedsRefresh(100_000, 30_000), false);
    assert.equal(tokenNeedsRefresh(100_000, 40_000), true);
  });
});
