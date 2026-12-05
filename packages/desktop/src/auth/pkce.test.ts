import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  AUTH_REDIRECT_URI,
  assertTokenExchange,
  authorizationCodeBody,
  buildAuthorizeUrl,
  codeChallengeS256,
  createCodeVerifier,
  isCognitoHostedUrl,
  parseAuthCallback,
  refreshTokenBody,
} from './pkce.js';

describe('PKCE public client', () => {
  it('builds an S256 challenge and an authorize URL with no client secret', async () => {
    const verifier = createCodeVerifier(new Uint8Array(32).fill(7));
    assert.match(verifier, /^[A-Za-z0-9_-]+$/);
    assert.ok(verifier.length >= 43);
    const challenge = await codeChallengeS256(verifier);
    assert.equal(challenge, createHash('sha256').update(verifier).digest('base64url'));

    const url = new URL(
      buildAuthorizeUrl({
        region: 'us-west-2',
        domainPrefix: 'nodestudio-example',
        clientId: 'publicclientid',
        challenge,
        state: 'state123',
      }),
    );
    assert.equal(url.origin, 'https://nodestudio-example.auth.us-west-2.amazoncognito.com');
    assert.equal(url.pathname, '/oauth2/authorize');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('code_challenge'), challenge);
    assert.equal(url.searchParams.get('client_id'), 'publicclientid');
    assert.equal(url.searchParams.get('redirect_uri'), AUTH_REDIRECT_URI);
    assert.equal(url.searchParams.has('client_secret'), false);

    const codeBody = authorizationCodeBody({ clientId: 'publicclientid', code: 'auth-code', verifier });
    const refreshBody = refreshTokenBody('publicclientid', 'refresh-token');
    assert.equal(codeBody.includes('client_secret'), false);
    assert.equal(refreshBody.includes('client_secret'), false);
    assert.match(codeBody, /grant_type=authorization_code/);
    assert.match(refreshBody, /grant_type=refresh_token/);
  });

  it('accepts only the desktop callback and the hosted UI pages', () => {
    assert.deepEqual(parseAuthCallback('nodestudio://auth/callback?code=abc&state=xyz'), {
      code: 'abc',
      state: 'xyz',
    });
    const denied = parseAuthCallback('nodestudio://auth/callback?error=access_denied&error_description=No');
    assert.ok('error' in denied);
    assert.ok('error' in parseAuthCallback('https://evil.example/callback?code=a&state=b'));

    const hosted = 'https://nodestudio-example.auth.us-west-2.amazoncognito.com/oauth2/authorize?client_id=public';
    assert.equal(isCognitoHostedUrl(hosted), true);
    assert.equal(isCognitoHostedUrl('https://example.com/oauth2/authorize'), false);
    assert.equal(isCognitoHostedUrl('http://nodestudio-example.auth.us-west-2.amazoncognito.com/oauth2/authorize'), false);
    assert.equal(
      isCognitoHostedUrl('https://user:pass@nodestudio-example.auth.us-west-2.amazoncognito.com/oauth2/authorize'),
      false,
    );
    assert.equal(isCognitoHostedUrl('https://nodestudio-example.auth.us-west-2.amazoncognito.com/oauth2/token'), false);
  });

  it('refuses a token exchange that carries a client secret or leaves Cognito', () => {
    const tokenUrl = 'https://nodestudio-example.auth.us-west-2.amazoncognito.com/oauth2/token';
    assert.doesNotThrow(() =>
      assertTokenExchange(tokenUrl, 'grant_type=authorization_code&client_id=publicclientid&code=c&code_verifier=v'),
    );
    assert.throws(() => assertTokenExchange(tokenUrl, 'grant_type=authorization_code&client_id=public&client_secret=hide-me'));
    assert.throws(() => assertTokenExchange('https://example.com/oauth2/token', 'grant_type=refresh_token&client_id=public'));
  });
});
