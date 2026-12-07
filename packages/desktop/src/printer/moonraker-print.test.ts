import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { controlPrint, parseMoonrakerAction, safeGcodeName, uploadAndStartPrint } from './moonraker-print.js';

const address = { host: '192.168.1.40', port: 7125 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('Moonraker print commands', () => {
  it('parses an upload path, a start, and a refused command', () => {
    const uploaded = parseMoonrakerAction({ result: { item: { path: 'gcodes/plate.gcode', root: 'gcodes' } } });
    assert.equal(uploaded.ok, true);
    if (uploaded.ok) assert.equal(uploaded.filename, 'plate.gcode');
    const started = parseMoonrakerAction({ result: 'ok' });
    assert.equal(started.ok, true);
    const refused = parseMoonrakerAction({ error: { message: 'Klippy Host not connected' } });
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.match(refused.detail, /Klippy/);
    assert.equal(parseMoonrakerAction('nope').ok, false);
    assert.equal(safeGcodeName('../secret/../part.gcode'), 'part.gcode');
    assert.equal(safeGcodeName('my plate'), 'my plate.gcode');
  });

  it('uploads FDM G-code and starts it', async () => {
    const calls: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/server/files/upload')) {
        assert.ok(init?.body instanceof FormData);
        const file = init.body.get('file');
        assert.ok(file instanceof Blob);
        assert.equal(await file.text(), 'G1 X1\n');
        assert.equal(init.body.get('root'), 'gcodes');
        return jsonResponse({ result: { item: { path: 'plate.gcode', root: 'gcodes' } } });
      }
      assert.equal(init?.method, 'POST');
      assert.deepEqual(JSON.parse(String(init?.body)), { filename: 'plate.gcode' });
      return jsonResponse({ result: 'ok' });
    };
    const result = await uploadAndStartPrint(address, 'plate', 'G1 X1\n', fetchImpl);
    assert.deepEqual(calls, [
      'POST http://192.168.1.40:7125/server/files/upload',
      'POST http://192.168.1.40:7125/printer/print/start',
    ]);
    assert.equal(result.connection, 'connected');
    assert.equal(result.started, true);
    assert.equal(result.paused, false);
    assert.equal(result.filename, 'plate.gcode');
    assert.match(result.detail, /Printing plate\.gcode/);
  });

  it('does not claim a print started when Moonraker refuses or is offline', async () => {
    const refused = await uploadAndStartPrint(address, 'plate.gcode', 'G1 X1\n', async (input) => {
      if (String(input).endsWith('/upload')) return jsonResponse({ result: { item: { path: 'plate.gcode' } } });
      return jsonResponse({ error: { message: 'Klippy Host not connected' } });
    });
    assert.equal(refused.started, false);
    assert.equal(refused.connection, 'disconnected');
    assert.match(refused.detail, /did not start/);
    assert.match(refused.detail, /Klippy/);

    const offline = await uploadAndStartPrint(address, 'plate.gcode', 'G1 X1\n', () => Promise.reject(new Error('offline')));
    assert.equal(offline.started, false);
    assert.equal(offline.connection, 'disconnected');
    assert.match(offline.detail, /did not answer/);

    const empty = await uploadAndStartPrint(address, 'plate.gcode', '   ', async () => {
      throw new Error('should not be called');
    });
    assert.equal(empty.started, false);
    assert.match(empty.detail, /no FDM G-code/);
  });

  it('pauses a print and stays disconnected when pause is refused', async () => {
    const paused = await controlPrint(address, 'pause', async (input, init) => {
      assert.equal(String(input), 'http://192.168.1.40:7125/printer/print/pause');
      assert.equal(init?.method, 'POST');
      return jsonResponse({ result: 'ok' });
    });
    assert.equal(paused.connection, 'connected');
    assert.equal(paused.paused, true);
    assert.equal(paused.started, false);
    assert.equal(paused.detail, 'Paused.');

    const resumed = await controlPrint(address, 'resume', async () => jsonResponse({ result: 'ok' }));
    assert.equal(resumed.paused, false);
    assert.equal(resumed.detail, 'Printing.');

    const refused = await controlPrint(address, 'pause', async () => jsonResponse({ error: { message: 'Printer not ready' } }));
    assert.equal(refused.connection, 'disconnected');
    assert.equal(refused.paused, false);
    assert.match(refused.detail, /not ready/);

    const offline = await controlPrint(address, 'pause', () => Promise.reject(new Error('offline')));
    assert.equal(offline.connection, 'disconnected');
    assert.equal(offline.paused, false);
    assert.match(offline.detail, /did not answer/);
  });
});
