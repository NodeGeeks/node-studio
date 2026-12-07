import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createMemoryAssetStore } from './projects/asset-store.js';
import { projectKeys } from './projects/keys.js';
import { handleProjectSync } from './handlers/projects.js';
import type { HttpApiEvent } from './handlers/http.js';

const project = JSON.stringify({ format: 'nodestudio', version: 1, name: 'clip' });
const mesh = Buffer.from('solid clip').toString('base64');

function event(method: 'GET' | 'POST', userId: string | null, body?: unknown): HttpApiEvent {
  return {
    routeKey: `${method} /v1/projects/current`,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: {
      authorizer: { jwt: { claims: userId ? { sub: userId } : {} } },
    },
  };
}

describe('project sync', () => {
  it('stores the project and mesh under the caller prefix and will not read another user', async () => {
    const assets = createMemoryAssetStore();
    const saved = await handleProjectSync(event('POST', 'user-1', { project, mesh: { format: 'stl', dataBase64: mesh } }), { assets });
    assert.equal(saved.statusCode, 200);
    const body = JSON.parse(saved.body) as { projectKey: string; meshKey: string };
    assert.equal(body.projectKey, 'snapshots/user-1/project.nodestudio');
    assert.equal(body.meshKey, 'artifacts/user-1/mesh.stl');
    assert.deepEqual(body, projectKeys('user-1'));

    const loaded = await handleProjectSync(event('GET', 'user-1'), { assets });
    assert.equal(loaded.statusCode, 200);
    const roundTrip = JSON.parse(loaded.body) as { project: string; mesh: { dataBase64: string }; projectKey: string; meshKey: string };
    assert.equal(roundTrip.project, project);
    assert.equal(roundTrip.mesh.dataBase64, mesh);
    assert.equal(roundTrip.projectKey, body.projectKey);
    assert.equal(roundTrip.meshKey, body.meshKey);

    const other = await handleProjectSync(event('GET', 'user-2'), { assets });
    assert.equal(other.statusCode, 404);
    const stored = await assets.get('snapshots/user-1/project.nodestudio');
    assert.ok(stored);
    assert.equal(new TextDecoder().decode(stored.body), project);
  });

  it('refuses an anonymous caller and ignores a client-chosen key', async () => {
    const assets = createMemoryAssetStore();
    const anonymous = await handleProjectSync(event('POST', null, { project, mesh: { format: 'stl', dataBase64: mesh } }), { assets });
    assert.equal(anonymous.statusCode, 401);
    const extra = await handleProjectSync(
      event('POST', 'user-1', {
        project,
        mesh: { format: 'stl', dataBase64: mesh },
        projectKey: 'snapshots/user-2/project.nodestudio',
      }),
      { assets },
    );
    assert.equal(extra.statusCode, 400);
    assert.equal(await assets.get('snapshots/user-2/project.nodestudio'), null);
    const bad = await handleProjectSync(event('POST', 'user-1', { project: '{"format":"other","version":1}', mesh: { format: 'stl', dataBase64: mesh } }), {
      assets,
    });
    assert.equal(bad.statusCode, 400);
  });
});
