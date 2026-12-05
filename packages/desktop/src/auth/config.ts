import type { DesktopConfig, StackOutputsConfig } from '../node-studio-api.js';
import { z } from 'zod';

const userPoolIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z]{2}-[a-z]+-\d_[A-Za-z0-9]+$/, 'UserPoolId must look like us-east-1_AbCdEfGhI');

const clientIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9]+$/, 'UserPoolClientId must be the public app client id');

const endpointSchema = z
  .string()
  .trim()
  .url()
  .refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '';
  }, 'ApiEndpointUrl must be an https URL without credentials');

const domainSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'CognitoDomain must be a hosted UI prefix');

/**
 * Public CloudFormation outputs. `CognitoDomain` is the hosted UI prefix from the
 * stack (for example `nodestudio-<account-id>`). It is not a secret, and there is
 * no client secret: the desktop client is public and signs in with PKCE.
 */
export const stackOutputsSchema = z
  .object({
    UserPoolId: userPoolIdSchema,
    UserPoolClientId: clientIdSchema,
    ApiEndpointUrl: endpointSchema,
    CognitoDomain: domainSchema.optional(),
  })
  .strict();

const PUBLIC_KEYS = ['UserPoolId', 'UserPoolClientId', 'ApiEndpointUrl', 'CognitoDomain'] as const;

function blank(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Copy only the public output fields from each layer. Later layers win.
 * A client secret, if someone pasted one into the file, is dropped.
 */
export function mergePublicConfig(...layers: unknown[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const layer of layers) {
    if (layer === null || typeof layer !== 'object' || Array.isArray(layer)) continue;
    const record = layer as Record<string, unknown>;
    for (const key of PUBLIC_KEYS) {
      const value = blank(record[key]);
      if (value !== undefined) out[key] = value;
    }
  }
  return out;
}

export function configFromEnv(env: Record<string, string | undefined>): Record<string, string> {
  const merged = mergePublicConfig({
    UserPoolId: env['NODESTUDIO_USER_POOL_ID'],
    UserPoolClientId: env['NODESTUDIO_USER_POOL_CLIENT_ID'],
    ApiEndpointUrl: env['NODESTUDIO_API_ENDPOINT_URL'],
    CognitoDomain: env['NODESTUDIO_COGNITO_DOMAIN'],
  });
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(merged)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

export function parseStackOutputs(raw: unknown): StackOutputsConfig | null {
  const merged = mergePublicConfig(raw);
  const domain = blank(merged['CognitoDomain']);
  const candidate: Record<string, unknown> = {
    UserPoolId: merged['UserPoolId'],
    UserPoolClientId: merged['UserPoolClientId'],
    ApiEndpointUrl: merged['ApiEndpointUrl'],
  };
  if (domain !== undefined && domainSchema.safeParse(domain).success) {
    candidate['CognitoDomain'] = domain;
  }
  const parsed = stackOutputsSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function resolveDesktopConfig(raw: unknown): DesktopConfig {
  const outputs = parseStackOutputs(raw);
  if (!outputs) {
    return {
      outputs: null,
      api: 'mock',
      signIn: 'unavailable',
      notice:
        'Local bypass. No stack outputs are configured, so sign-in is skipped and the co-pilot uses a local mock.',
    };
  }
  if (!outputs.CognitoDomain) {
    return {
      outputs,
      api: 'live',
      signIn: 'unavailable',
      notice:
        'ApiEndpointUrl is set, but CognitoDomain is missing. Add the hosted UI prefix (not a secret), or use the local bypass.',
    };
  }
  return { outputs, api: 'live', signIn: 'pkce', notice: null };
}

export function regionFromUserPoolId(userPoolId: string): string | null {
  const match = /^([a-z]{2}-[a-z]+-\d)_[A-Za-z0-9]+$/.exec(userPoolId);
  return match?.[1] ?? null;
}

export function apiUrl(endpoint: string, path: string): string {
  const base = endpoint.endsWith('/') ? endpoint.slice(0, -1) : endpoint;
  return `${base}${path}`;
}
