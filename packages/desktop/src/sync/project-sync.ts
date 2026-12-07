import { apiRoutes, loadProjectResponseSchema, saveProjectResponseSchema } from '@nodestudio/shared';
import { apiUrl } from '../auth/config.js';

export interface AccountProject {
  project: string;
  projectKey: string;
  mesh: Uint8Array;
  meshKey: string;
}

/** Where a project file lives. Local bypass never leaves this computer. */
export function projectStorageNote(where: 'disk' | 'account', action?: 'saved' | 'opened', key?: string): string {
  if (where === 'disk' && action === 'saved') return 'Saved on this computer.';
  if (where === 'disk' && action === 'opened') return 'Opened from this computer.';
  if (where === 'disk') return 'Projects stay on this computer. Save and Open use this disk only.';
  if (where === 'account' && action === 'saved' && key) return `Saved to your account at ${key}.`;
  if (where === 'account' && action === 'opened' && key) return `Opened from your account at ${key}.`;
  return 'Save to account stores this project and mesh under your prefix.';
}

export async function saveAccountProject(input: {
  endpoint: string;
  token: string;
  project: string;
  mesh: Uint8Array;
  fetchImpl?: typeof fetch;
}): Promise<{ projectKey: string; meshKey: string }> {
  const response = await request(input.fetchImpl ?? fetch, input.endpoint, 'POST', input.token, {
    project: input.project,
    mesh: { format: 'stl', dataBase64: bytesToBase64(input.mesh) },
  });
  return saveProjectResponseSchema.parse(response);
}

export async function loadAccountProject(input: {
  endpoint: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<AccountProject> {
  const response = loadProjectResponseSchema.parse(await request(input.fetchImpl ?? fetch, input.endpoint, 'GET', input.token));
  return {
    project: response.project,
    projectKey: response.projectKey,
    meshKey: response.meshKey,
    mesh: base64ToBytes(response.mesh.dataBase64),
  };
}

async function request(fetchImpl: typeof fetch, endpoint: string, method: 'GET' | 'POST', token: string, body?: unknown): Promise<unknown> {
  if (!token.trim()) throw new Error('Sign in before saving a project to your account.');
  let response: Response;
  try {
    response = await fetchImpl(apiUrl(endpoint, apiRoutes.projectCurrent.path), {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error('The account did not answer.');
  }
  if (!response.ok) throw new Error(await readError(response));
  return response.json();
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === 'string' && body.message.trim().length > 0) return body.message.trim();
  } catch {
    // The status line is enough when the body is not JSON.
  }
  return `Project API returned ${response.status}.`;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (bytes.length === 0) throw new Error('The saved mesh was empty.');
  return bytes;
}
