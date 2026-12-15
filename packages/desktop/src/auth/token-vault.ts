/**
 * Cognito session sealing. The main process encrypts with Electron safeStorage
 * before anything is written. Callers must not log the plaintext or the cipher text.
 */

export interface TokenCipher {
  available: boolean;
  encrypt: (plainText: string) => string;
  decrypt: (cipherText: string) => string;
}

export interface SealedSession {
  stored: boolean;
  cipherText?: string;
}

/** Encrypt a session. Refuse to persist when encryption is missing or the cipher still holds the plaintext. */
export function sealSession(plainText: string, cipher: TokenCipher): SealedSession {
  if (!cipher.available || plainText.length === 0) return { stored: false };
  let cipherText: string;
  try {
    cipherText = cipher.encrypt(plainText);
  } catch {
    return { stored: false };
  }
  if (cipherText.length === 0 || cipherText === plainText || cipherText.includes(plainText)) {
    return { stored: false };
  }
  return { stored: true, cipherText };
}

/** Decrypt a session file. A missing cipher or a failed decrypt returns null and does not throw the token. */
export function openSession(cipherText: string, cipher: TokenCipher): string | null {
  if (!cipher.available || cipherText.length === 0) return null;
  try {
    const plainText = cipher.decrypt(cipherText);
    return plainText.length > 0 ? plainText : null;
  } catch {
    return null;
  }
}

/** Strip bearer tokens and token fields before a message is shown or logged. */
export function redactSecrets(message: string): string {
  return message
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(
      /"(id_token|access_token|refresh_token|idToken|accessToken|refreshToken)"\s*:\s*"[^"]*"/g,
      '"$1": "[redacted]"',
    )
    .replace(/(refresh_token|id_token|access_token)=([^&\s]+)/g, '$1=[redacted]');
}
