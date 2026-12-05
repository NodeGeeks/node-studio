/** Redirect registered on the Cognito app client. There is no client secret. */
export const AUTH_REDIRECT_URI = 'nodestudio://auth/callback';

export const LOGOUT_REDIRECT_URI = 'nodestudio://auth/logout';

const SCOPES = 'openid email profile';

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

export function createCodeVerifier(random?: Uint8Array): string {
  const bytes = random ?? crypto.getRandomValues(new Uint8Array(32));
  return base64UrlEncode(bytes);
}

export function createOAuthState(random?: Uint8Array): string {
  const bytes = random ?? crypto.getRandomValues(new Uint8Array(16));
  return base64UrlEncode(bytes);
}

export async function codeChallengeS256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

export function hostedUiOrigin(region: string, domainPrefix: string): string {
  return `https://${domainPrefix}.auth.${region}.amazoncognito.com`;
}

export function buildAuthorizeUrl(input: {
  region: string;
  domainPrefix: string;
  clientId: string;
  challenge: string;
  state: string;
  redirectUri?: string;
}): string {
  const url = new URL(`${hostedUiOrigin(input.region, input.domainPrefix)}/oauth2/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri ?? AUTH_REDIRECT_URI);
  url.searchParams.set('scope', SCOPES);
  url.searchParams.set('code_challenge', input.challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  return url.toString();
}

export function buildLogoutUrl(input: { region: string; domainPrefix: string; clientId: string }): string {
  const url = new URL(`${hostedUiOrigin(input.region, input.domainPrefix)}/logout`);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('logout_uri', LOGOUT_REDIRECT_URI);
  return url.toString();
}

export function tokenEndpoint(region: string, domainPrefix: string): string {
  return `${hostedUiOrigin(region, domainPrefix)}/oauth2/token`;
}

/** Form body for the authorization-code grant. The public client sends no client_secret. */
export function authorizationCodeBody(input: {
  clientId: string;
  code: string;
  verifier: string;
  redirectUri?: string;
}): string {
  const body = new URLSearchParams();
  body.set('grant_type', 'authorization_code');
  body.set('client_id', input.clientId);
  body.set('code', input.code);
  body.set('redirect_uri', input.redirectUri ?? AUTH_REDIRECT_URI);
  body.set('code_verifier', input.verifier);
  return body.toString();
}

/** Form body for a refresh. The public client sends no client_secret. */
export function refreshTokenBody(clientId: string, refreshToken: string): string {
  const body = new URLSearchParams();
  body.set('grant_type', 'refresh_token');
  body.set('client_id', clientId);
  body.set('refresh_token', refreshToken);
  return body.toString();
}

export interface AuthCallbackSuccess {
  code: string;
  state: string;
}

export function parseAuthCallback(value: string): AuthCallbackSuccess | { error: string } {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { error: 'Sign-in redirect was not a URL.' };
  }
  if (url.protocol !== 'nodestudio:' || url.hostname !== 'auth' || url.pathname !== '/callback') {
    return { error: 'Sign-in redirect did not match nodestudio://auth/callback.' };
  }
  const oauthError = url.searchParams.get('error_description') ?? url.searchParams.get('error');
  if (oauthError) return { error: oauthError };
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (!code || !state) return { error: 'Sign-in redirect is missing the authorization code.' };
  return { code, state };
}

/** Browser URLs the main process is willing to open. Token exchange stays in the main process. */
export function isCognitoHostedUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return false;
  if (!url.hostname.endsWith('.amazoncognito.com')) return false;
  return url.pathname === '/oauth2/authorize' || url.pathname === '/logout';
}

/** Reject anything other than the Cognito token endpoint, and reject a client secret. */
export function assertTokenExchange(tokenUrl: string, body: string): void {
  if (body.length === 0 || body.length > 16_384) {
    throw new Error('Token request is empty or too large.');
  }
  let url: URL;
  try {
    url = new URL(tokenUrl);
  } catch {
    throw new Error('Token URL is invalid.');
  }
  if (
    url.protocol !== 'https:' ||
    url.username !== '' ||
    url.password !== '' ||
    !url.hostname.endsWith('.amazoncognito.com') ||
    url.pathname !== '/oauth2/token'
  ) {
    throw new Error('Token URL must be the Cognito hosted UI token endpoint.');
  }
  const params = new URLSearchParams(body);
  if (params.has('client_secret')) {
    throw new Error('The desktop client is public. Do not send a client secret.');
  }
  const grant = params.get('grant_type');
  if (grant !== 'authorization_code' && grant !== 'refresh_token') {
    throw new Error('Unsupported token grant.');
  }
  if (!params.get('client_id')) throw new Error('Token request is missing client_id.');
}
