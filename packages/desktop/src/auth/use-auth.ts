import { useCallback, useEffect, useRef, useState } from 'react';
import type { DesktopConfig } from '../node-studio-api.js';
import { regionFromUserPoolId, resolveDesktopConfig } from './config.js';
import {
  authorizationCodeBody,
  buildAuthorizeUrl,
  buildLogoutUrl,
  codeChallengeS256,
  createCodeVerifier,
  createOAuthState,
  parseAuthCallback,
  refreshTokenBody,
  tokenEndpoint,
} from './pkce.js';
import { sessionFromTokenResponse, storedSessionSchema, tokenNeedsRefresh, type StoredSession } from './session.js';
import { redactSecrets } from './token-vault.js';

function authMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return redactSecrets(message);
}

const signedOutConfig = resolveDesktopConfig(null);

function desktopApi() {
  return window.nodeStudioAPI ?? null;
}

export interface AuthState {
  config: DesktopConfig;
  ready: boolean;
  session: StoredSession | null;
  bypass: boolean;
  authError: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  useLocalBypass: () => void;
  leaveBypass: () => void;
  getIdToken: () => Promise<string | null>;
}

export function useAuth(): AuthState {
  const [config, setConfig] = useState<DesktopConfig>(signedOutConfig);
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [bypass, setBypass] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const configRef = useRef(config);
  const sessionRef = useRef(session);
  const bypassRef = useRef(bypass);
  const pendingRef = useRef<{ verifier: string; state: string } | null>(null);
  const refreshRef = useRef<Promise<StoredSession | null> | null>(null);

  configRef.current = config;
  sessionRef.current = session;
  bypassRef.current = bypass;

  const remember = useCallback((next: StoredSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  useEffect(() => {
    let cancel = false;
    const api = desktopApi();
    if (!api) {
      setReady(true);
      return;
    }
    void (async () => {
      try {
        const next = await api.getDesktopConfig();
        if (cancel) return;
        setConfig(next);
        configRef.current = next;
        if (next.signIn !== 'pkce') return;
        const raw = await api.readSession();
        if (!raw || cancel) return;
        const parsed = storedSessionSchema.safeParse(JSON.parse(raw) as unknown);
        if (parsed.success) remember(parsed.data);
      } catch (error) {
        if (!cancel) setAuthError(authMessage(error));
      } finally {
        if (!cancel) setReady(true);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [remember]);

  const refreshSession = useCallback(
    async (current: StoredSession): Promise<StoredSession | null> => {
      if (refreshRef.current) return refreshRef.current;
      const run = (async () => {
        const api = desktopApi();
        const outputs = configRef.current.outputs;
        if (!api || !outputs?.CognitoDomain) return null;
        const region = regionFromUserPoolId(outputs.UserPoolId);
        if (!region) return null;
        const json = await api.exchangeToken({
          tokenUrl: tokenEndpoint(region, outputs.CognitoDomain),
          body: refreshTokenBody(outputs.UserPoolClientId, current.refreshToken),
        });
        const next = sessionFromTokenResponse(json, Date.now(), current.refreshToken);
        if (!next) return null;
        await api.writeSession(JSON.stringify(next));
        remember(next);
        return next;
      })();
      refreshRef.current = run;
      try {
        return await run;
      } finally {
        refreshRef.current = null;
      }
    },
    [remember],
  );

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (bypassRef.current || configRef.current.api === 'mock') return null;
    const current = sessionRef.current;
    if (!current) return null;
    if (!tokenNeedsRefresh(current.expiresAtMs, Date.now())) return current.idToken;
    try {
      const next = await refreshSession(current);
      return next?.idToken ?? null;
    } catch {
      remember(null);
      const api = desktopApi();
      if (api) await api.clearSession();
      setAuthError('The session expired. Sign in again, or use the local bypass.');
      return null;
    }
  }, [refreshSession, remember]);

  const completeSignIn = useCallback(
    async (url: string) => {
      const api = desktopApi();
      const outputs = configRef.current.outputs;
      const pending = pendingRef.current;
      if (!api || !outputs?.CognitoDomain || !pending) return;
      const parsed = parseAuthCallback(url);
      if ('error' in parsed) {
        setAuthError(parsed.error);
        return;
      }
      if (parsed.state !== pending.state) {
        setAuthError('Sign-in state did not match. Try again.');
        return;
      }
      const region = regionFromUserPoolId(outputs.UserPoolId);
      if (!region) {
        setAuthError('UserPoolId does not include an AWS region.');
        return;
      }
      try {
        const json = await api.exchangeToken({
          tokenUrl: tokenEndpoint(region, outputs.CognitoDomain),
          body: authorizationCodeBody({
            clientId: outputs.UserPoolClientId,
            code: parsed.code,
            verifier: pending.verifier,
          }),
        });
        const next = sessionFromTokenResponse(json, Date.now());
        if (!next) {
          setAuthError('Cognito did not return tokens for the public client.');
          return;
        }
        pendingRef.current = null;
        const stored = await api.writeSession(JSON.stringify(next));
        setBypass(false);
        remember(next);
        setAuthError(
          stored
            ? null
            : 'Signed in for this window. Secure token storage is unavailable, so the session is not saved.',
        );
      } catch (error) {
        setAuthError(authMessage(error));
      }
    },
    [remember],
  );

  useEffect(() => {
    const api = desktopApi();
    if (!api) return;
    return api.onAuthCallback((url) => {
      void completeSignIn(url);
    });
  }, [completeSignIn]);

  const signIn = useCallback(async () => {
    const api = desktopApi();
    const outputs = configRef.current.outputs;
    if (!api || !outputs?.CognitoDomain) {
      setAuthError('Sign-in needs the stack outputs and CognitoDomain. Use the local bypass to keep working here.');
      return;
    }
    const region = regionFromUserPoolId(outputs.UserPoolId);
    if (!region) {
      setAuthError('UserPoolId does not include an AWS region.');
      return;
    }
    const verifier = createCodeVerifier();
    const state = createOAuthState();
    pendingRef.current = { verifier, state };
    const challenge = await codeChallengeS256(verifier);
    const url = buildAuthorizeUrl({
      region,
      domainPrefix: outputs.CognitoDomain,
      clientId: outputs.UserPoolClientId,
      challenge,
      state,
    });
    await api.openExternal(url);
    setAuthError(null);
  }, []);

  const signOut = useCallback(async () => {
    const api = desktopApi();
    remember(null);
    if (api) await api.clearSession();
    const outputs = configRef.current.outputs;
    if (!api || !outputs?.CognitoDomain) return;
    const region = regionFromUserPoolId(outputs.UserPoolId);
    if (!region) return;
    try {
      await api.openExternal(
        buildLogoutUrl({
          region,
          domainPrefix: outputs.CognitoDomain,
          clientId: outputs.UserPoolClientId,
        }),
      );
    } catch {
      // The local session is already cleared.
    }
  }, [remember]);

  const useLocalBypass = useCallback(() => {
    setBypass(true);
    setAuthError(null);
  }, []);

  const leaveBypass = useCallback(() => {
    if (configRef.current.api === 'mock') return;
    setBypass(false);
  }, []);

  return {
    config,
    ready,
    session,
    bypass,
    authError,
    signIn,
    signOut,
    useLocalBypass,
    leaveBypass,
    getIdToken,
  };
}
