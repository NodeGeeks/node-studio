import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { digestAuthorization, parseDigestChallenge } from './digest.js';
import { parseOctoPrintJob, uploadAndStartOctoPrint } from './octoprint.js';
import { parsePrusaLinkStatus, uploadAndStartPrusaLink } from './prusalink.js';
import { parseSdcpDiscovery, parseSdcpStatus, sdcpUploadNote } from './sdcp.js';
import { parseAnycubicInfo, parseAnycubicReport } from './anycubic.js';
import { parseMachineState } from '../machine-state.js';
import { monitorLabel } from './types.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('LAN printer protocols', () => {
  it('keeps an old Moonraker link and reads a saved protocol', () => {
    const legacy = parseMachineState({
      version: 1,
      library: { activeId: 'missing', profiles: [] },
      link: { host: 'printer.local', port: 7125, cameraUrl: '' },
    });
    assert.equal(legacy.link.protocol, 'moonraker');
    assert.equal(legacy.link.port, 7125);
    const saved = parseMachineState({
      link: { protocol: 'octoprint', host: 'octo.local', port: 80, cameraUrl: '', apiKey: 'key', username: '', serial: '' },
    });
    assert.equal(saved.link.protocol, 'octoprint');
    assert.equal(saved.link.apiKey, 'key');
  });

  it('builds a digest header from a PrusaLink challenge', () => {
    const challenge = parseDigestChallenge('Digest realm="Printer", nonce="abc", qop="auth", algorithm=MD5');
    assert.ok(challenge);
    if (!challenge) return;
    const header = digestAuthorization({
      username: 'maker',
      password: 'secret',
      method: 'GET',
      uri: '/api/v1/status',
      challenge,
      nc: '00000001',
      cnonce: 'fixed',
    });
    assert.match(header, /^Digest /);
    assert.match(header, /username="maker"/);
    assert.doesNotMatch(header, /secret/);
  });

  it('reads PrusaLink printing progress and stays disconnected on a bad body', () => {
    const printing = parsePrusaLinkStatus({
      printer: { state: 'PRINTING' },
      job: { id: 7, progress: 42, file: { display_name: 'part.sl1' } },
    });
    assert.equal(printing.connection, 'connected');
    assert.equal(printing.activity, 'printing');
    assert.equal(printing.progress, 0.42);
    assert.equal(monitorLabel(printing), 'Printing 42%');
    assert.equal(parsePrusaLinkStatus({}).connection, 'disconnected');
  });

  it('does not claim a PrusaLink print started when upload is refused', async () => {
    const refused = await uploadAndStartPrusaLink(
      { host: 'sl1.local', port: 80 },
      { username: 'maker', password: 'secret' },
      'part.sl1',
      new Uint8Array([1, 2, 3]),
      async (input) => {
        const url = String(input);
        if (url.endsWith('/api/v1/storage')) return jsonResponse({ storage_list: [{ path: '/usb', available: true }] });
        return new Response('no', { status: 409 });
      },
    );
    assert.equal(refused.started, false);
    assert.equal(refused.connection, 'disconnected');
    assert.match(refused.detail, /refused the upload/);
  });

  it('reads OctoPrint progress and refuses a start the server did not accept', async () => {
    const printing = parseOctoPrintJob({
      state: 'Printing',
      job: { file: { name: 'plate.gcode' } },
      progress: { completion: 25 },
    });
    assert.equal(printing.activity, 'printing');
    assert.equal(printing.progress, 0.25);
    const refused = await uploadAndStartOctoPrint(
      { host: 'octo.local', port: 80 },
      'key',
      'plate.gcode',
      'G1 X1\n',
      async () => jsonResponse({ effectivePrint: false }, 201),
    );
    assert.equal(refused.started, false);
    assert.match(refused.detail, /did not start/);
  });

  it('reads SDCP status and does not treat an SL1 note as an upload', () => {
    const printing = parseSdcpStatus({
      Status: {
        CurrentStatus: 1,
        PrintInfo: { Status: 3, CurrentLayer: 10, TotalLayer: 40, Filename: 'part.ctb', ErrorNumber: 0 },
      },
    });
    assert.equal(printing.connection, 'connected');
    assert.equal(printing.activity, 'printing');
    assert.equal(printing.progress, 0.25);
    const found = parseSdcpDiscovery(
      { Data: { Name: 'Saturn', MachineName: 'Saturn 4', MainboardIP: '192.168.1.8', MainboardID: 'abcd' } },
      '192.168.1.8',
    );
    assert.equal(found?.host, '192.168.1.8');
    assert.match(sdcpUploadNote, /SL1/);
    assert.equal(parseSdcpStatus({}).connection, 'disconnected');
  });

  it('rejects Anycubic cloud mode and reads a LAN job', () => {
    const cloud = parseAnycubicInfo({ ctrlType: 'cloud', token: 'x'.repeat(32), ctrlInfoUrl: 'http://printer/ctrl', modelId: 20025 });
    assert.equal(cloud.ok, false);
    if (!cloud.ok) assert.match(cloud.detail, /LAN Mode/);
    const lan = parseAnycubicInfo({
      ctrlType: 'lan',
      token: '0123456789abcdeffedcba9876543210',
      ctrlInfoUrl: 'http://10.0.0.8:18910/ctrl',
      modelId: '20025',
    });
    assert.equal(lan.ok, true);
    const printing = parseAnycubicReport({
      state: 'busy',
      project: { state: 'printing', progress: 60, filename: 'part.gcode', pause: 0 },
      urls: { rtspUrl: 'http://10.0.0.8:18088/flv' },
    });
    assert.equal(printing.activity, 'printing');
    assert.equal(printing.progress, 0.6);
  });
});
