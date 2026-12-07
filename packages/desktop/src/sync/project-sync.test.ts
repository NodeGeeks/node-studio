import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadAccountProject, projectStorageNote, saveAccountProject } from './project-sync.js';

const project = JSON.stringify({ format: 'nodestudio', version: 1 });
const mesh = Uint8Array.from([115, 111, 108, 105, 100]);

describe('account project sync', () => {
  it('posts the project and mesh with the signed-in token and loads them back', async () => {
    const calls: { url: string; method: string; authorization: string; body: string }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push({ url, method: init?.method ?? 'GET', authorization: headers.get('authorization') ?? '', body });
      if (init?.method === 'POST') {
        return Response.json({
          projectKey: 'snapshots/user-1/project.nodestudio',
          meshKey: 'artifacts/user-1/mesh.stl',
        });
      }
      const saved = JSON.parse(calls[0]?.body ?? '{}') as { mesh: { dataBase64: string } };
      return Response.json({
        projectKey: 'snapshots/user-1/project.nodestudio',
        project,
        meshKey: 'artifacts/user-1/mesh.stl',
        mesh: { format: 'stl', dataBase64: saved.mesh.dataBase64 },
      });
    };

    const saved = await saveAccountProject({
      endpoint: 'https://api.example.com/',
      token: 'id-token',
      project,
      mesh,
      fetchImpl,
    });
    const loaded = await loadAccountProject({ endpoint: 'https://api.example.com/', token: 'id-token', fetchImpl });
    assert.equal(calls[0]?.url, 'https://api.example.com/v1/projects/current');
    assert.equal(calls[0]?.method, 'POST');
    assert.equal(calls[1]?.method, 'GET');
    for (const call of calls) {
      assert.equal(call.authorization, 'Bearer id-token');
      assert.equal(call.body.includes('client_secret'), false);
    }
    assert.match(calls[0]?.body ?? '', /nodestudio/);
    assert.match(calls[0]?.body ?? '', /"format":"stl"/);
    assert.equal(saved.projectKey, 'snapshots/user-1/project.nodestudio');
    assert.equal(loaded.project, project);
    assert.deepEqual(loaded.mesh, mesh);
    assert.equal(loaded.meshKey, 'artifacts/user-1/mesh.stl');
  });

  it('keeps the local bypass note on this computer', () => {
    assert.equal(projectStorageNote('disk'), 'Projects stay on this computer. Save and Open use this disk only.');
    assert.equal(projectStorageNote('disk', 'saved'), 'Saved on this computer.');
    assert.equal(projectStorageNote('disk', 'opened'), 'Opened from this computer.');
    assert.match(projectStorageNote('account', 'saved', 'snapshots/user-1/project.nodestudio'), /snapshots\/user-1/);
  });
});