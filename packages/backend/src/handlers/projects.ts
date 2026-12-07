import { loadProjectResponseSchema, saveProjectRequestSchema, saveProjectResponseSchema } from '@nodestudio/shared';
import type { AssetStore } from '../projects/asset-store.js';
import { createS3AssetStore } from '../projects/asset-store.js';
import { defaultAssetPrefixes, projectKeys, type AssetPrefixes } from '../projects/keys.js';
import { jsonResult, userIdFromEvent, validationError, type HttpApiEvent, type HttpApiResult } from './http.js';

export interface ProjectSyncDeps {
  assets: AssetStore;
  prefixes?: AssetPrefixes;
}

/**
 * POST and GET /v1/projects/current.
 * Stores the .nodestudio file and the STL under the caller's own prefix.
 */
export async function handleProjectSync(event: HttpApiEvent, deps: ProjectSyncDeps): Promise<HttpApiResult> {
  const userId = userIdFromEvent(event);
  if (userId === 'anonymous') {
    return jsonResult(401, { error: 'Unauthorized', message: 'Sign in before saving a project.' });
  }
  let keys;
  try {
    keys = projectKeys(userId, deps.prefixes ?? defaultAssetPrefixes);
  } catch (error) {
    return jsonResult(401, { error: 'Unauthorized', message: error instanceof Error ? error.message : 'Sign in before saving a project.' });
  }

  const method = requestMethod(event);
  if (method === 'GET') return loadProject(deps.assets, keys);
  if (method === 'POST') return saveProject(event, deps.assets, keys);
  return jsonResult(405, { error: 'MethodNotAllowed', message: 'Use GET or POST for the current project.' });
}

/** Lambda entry. Uses the assets bucket from the environment and does not embed secrets. */
export async function handler(event: HttpApiEvent): Promise<HttpApiResult> {
  const bucket = process.env.ASSETS_BUCKET_NAME?.trim();
  if (!bucket) return jsonResult(500, { error: 'ConfigError', message: 'Project storage is not configured.' });
  return handleProjectSync(event, {
    assets: createS3AssetStore(bucket),
    prefixes: {
      snapshots: process.env.SNAPSHOT_PREFIX?.trim() || defaultAssetPrefixes.snapshots,
      artifacts: process.env.ARTIFACT_PREFIX?.trim() || defaultAssetPrefixes.artifacts,
    },
  });
}

async function saveProject(
  event: HttpApiEvent,
  assets: AssetStore,
  keys: { projectKey: string; meshKey: string },
): Promise<HttpApiResult> {
  if (event.body === undefined || event.body === null || event.body === '') {
    return jsonResult(400, { error: 'ValidationError', message: 'Request body is required.' });
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return jsonResult(400, { error: 'ValidationError', message: 'Request body must be JSON.' });
  }
  const request = saveProjectRequestSchema.safeParse(value);
  if (!request.success) return validationError(request.error);
  if (!isProjectFile(request.data.project)) {
    return jsonResult(400, { error: 'ValidationError', message: 'Project contents are not a NodeStudio file.' });
  }
  let mesh: Uint8Array;
  try {
    mesh = decodeBase64(request.data.mesh.dataBase64);
  } catch {
    return jsonResult(400, { error: 'ValidationError', message: 'The mesh was not valid base64.' });
  }
  await assets.put(keys.projectKey, new TextEncoder().encode(request.data.project), 'application/json');
  await assets.put(keys.meshKey, mesh, 'model/stl');
  return jsonResult(200, saveProjectResponseSchema.parse(keys));
}

async function loadProject(assets: AssetStore, keys: { projectKey: string; meshKey: string }): Promise<HttpApiResult> {
  const projectObject = await assets.get(keys.projectKey);
  const meshObject = await assets.get(keys.meshKey);
  if (!projectObject || !meshObject) {
    return jsonResult(404, { error: 'NotFound', message: 'No project is saved for this account.' });
  }
  const project = new TextDecoder().decode(projectObject.body);
  if (!isProjectFile(project)) {
    return jsonResult(500, { error: 'StorageError', message: 'The saved project could not be read.' });
  }
  return jsonResult(
    200,
    loadProjectResponseSchema.parse({
      projectKey: keys.projectKey,
      project,
      meshKey: keys.meshKey,
      mesh: { format: 'stl', dataBase64: Buffer.from(meshObject.body).toString('base64') },
    }),
  );
}

function requestMethod(event: HttpApiEvent): string {
  const route = event.routeKey ?? '';
  const fromRoute = route.split(' ')[0];
  if (fromRoute === 'GET' || fromRoute === 'POST') return fromRoute;
  return event.requestContext?.http?.method?.toUpperCase() ?? '';
}

function isProjectFile(contents: string): boolean {
  try {
    const value = JSON.parse(contents) as { format?: unknown; version?: unknown };
    return value.format === 'nodestudio' && value.version === 1;
  } catch {
    return false;
  }
}

function decodeBase64(value: string): Uint8Array {
  const cleaned = value.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned) || cleaned.length % 4 === 1) {
    throw new Error('invalid base64');
  }
  const bytes = Uint8Array.from(Buffer.from(cleaned, 'base64'));
  if (bytes.length === 0) throw new Error('empty');
  return bytes;
}
