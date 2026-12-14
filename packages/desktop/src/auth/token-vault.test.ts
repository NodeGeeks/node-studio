import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveDesktopConfig } from './config.js';
import { openSession, redactSecrets, sealSession, type TokenCipher } from './token-vault.js';

const idToken = 'eyJhbGciOiJub25lIn0.eyJlbWFpbCI6InVzZXJAZXhhbXBsZS5jb20ifQ.signature';
const accessToken = 'access-token-value';
const refreshToken = 'refresh-token-value';

function sessionJson(): string {
  return JSON.stringify({ idToken, accessToken, refreshToken, expiresAtMs: 3_600_000 });
}

function base64Cipher(): TokenCipher {
  return {
    available: true,
    encrypt: (plainText) => Buffer.from(plainText, 'utf8').toString('base64'),
    decrypt: (cipherText) => Buffer.from(cipherText, 'base64').toString('utf8'),
  };
}

describe('Cognito token vault', () => {
  it('writes cipher text and keeps the tokens out of that text', () => {
    const plainText = sessionJson();
    const sealed = sealSession(plainText, base64Cipher());
    assert.equal(sealed.stored, true);
    assert.ok(sealed.cipherText);
    assert.notEqual(sealed.cipherText, plainText);
    assert.equal(sealed.cipherText.includes(idToken), false);
    assert.equal(sealed.cipherText.includes(accessToken), false);
    assert.equal(sealed.cipherText.includes(refreshToken), false);
    assert.equal(openSession(sealed.cipherText, base64Cipher()), plainText);
  });

  it('does not persist a session when encryption is unavailable', () => {
    const cipher: TokenCipher = {
      available: false,
      encrypt: () => {
        throw new Error('safeStorage is off');
      },
      decrypt: () => {
        throw new Error('safeStorage is off');
      },
    };
    const sealed = sealSession(sessionJson(), cipher);
    assert.deepEqual(sealed, { stored: false });
    assert.equal(openSession('anything', cipher), null);
  });

  it('refuses a cipher that still contains the session', () => {
    const plainText = sessionJson();
    const sealed = sealSession(plainText, {
      available: true,
      encrypt: (value) => value,
      decrypt: (value) => value,
    });
    assert.equal(sealed.stored, false);
    assert.equal(sealed.cipherText, undefined);
  });

  it('redacts tokens from a message and leaves the local bypass untouched', () => {
    const leaked = `Bearer ${idToken} {"idToken":"${idToken}","refreshToken":"${refreshToken}"} refresh_token=${refreshToken}`;
    const redacted = redactSecrets(leaked);
    assert.equal(redacted.includes(idToken), false);
    assert.equal(redacted.includes(refreshToken), false);
    assert.match(redacted, /Bearer \[redacted\]/);
    assert.match(redacted, /"idToken": "\[redacted\]"/);
    assert.match(redacted, /refresh_token=\[redacted\]/);
    const bypass = resolveDesktopConfig(null);
    assert.equal(bypass.api, 'mock');
    assert.equal(bypass.signIn, 'unavailable');
  });
});
