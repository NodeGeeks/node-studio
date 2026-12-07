import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  monitorLabel,
  moonrakerQueryUrl,
  parseCameraUrl,
  parseMoonrakerStatus,
  parsePrinterAddress,
  readMoonraker,
} from './moonraker.js';

const printing = {
  result: {
    status: {
      print_stats: { filename: 'bracket.gcode', state: 'printing' },
      display_status: { progress: 0.1 },
      virtual_sdcard: { progress: 0.42, is_active: true },
    },
  },
};

describe('Moonraker monitor', () => {
  it('reads printing progress from virtual_sdcard', () => {
    const state = parseMoonrakerStatus(printing);
    assert.equal(state.protocol, 'moonraker');
    assert.equal(state.connection, 'connected');
    assert.equal(state.activity, 'printing');
    assert.equal(state.progress, 0.42);
    assert.equal(state.filename, 'bracket.gcode');
    assert.equal(monitorLabel(state), 'Printing 42%');
  });

  it('treats a Klippy error and a dead socket as disconnected', async () => {
    const error = parseMoonrakerStatus({ error: { message: 'Klippy Host not connected' } });
    assert.equal(error.connection, 'disconnected');
    assert.equal(monitorLabel(error), 'Disconnected');
    assert.match(error.detail, /Klippy/);
    const offline = await readMoonraker({ host: 'printer.local', port: 7125 }, () => Promise.reject(new Error('offline')));
    assert.equal(offline.connection, 'disconnected');
    assert.equal(monitorLabel(offline), 'Disconnected');
    assert.match(offline.detail, /did not answer/);
  });

  it('labels an idle printer as connected and a paused one with progress', () => {
    const idle = parseMoonrakerStatus({
      result: { status: { print_stats: { state: 'standby', filename: '' }, display_status: { progress: 0 } } },
    });
    assert.equal(monitorLabel(idle), 'Connected');
    const paused = parseMoonrakerStatus({
      result: {
        status: {
          print_stats: { state: 'paused', filename: 'part.gcode' },
          virtual_sdcard: { progress: 0.5 },
        },
      },
    });
    assert.equal(monitorLabel(paused), 'Paused 50%');
  });

  it('builds a Moonraker URL and rejects credentialed hosts', () => {
    assert.equal(
      moonrakerQueryUrl({ host: '192.168.1.40', port: 7125 }),
      'http://192.168.1.40:7125/printer/objects/query?print_stats&display_status&virtual_sdcard',
    );
    assert.equal(parsePrinterAddress('printer.local', 7125).ok, true);
    assert.equal(parsePrinterAddress('http://printer.local', 7125).ok, false);
    assert.equal(parsePrinterAddress('user:secret@printer.local', 7125).ok, false);
    assert.equal(parsePrinterAddress('printer.local', 0).ok, false);
  });

  it('accepts an MJPEG stream and a snapshot URL', () => {
    const stream = parseCameraUrl('http://192.168.1.40/webcam/?action=stream');
    assert.equal(stream.ok, true);
    if (stream.ok) assert.equal(stream.kind, 'mjpeg');
    const snap = parseCameraUrl('http://192.168.1.40/webcam/?action=snapshot');
    assert.equal(snap.ok, true);
    if (snap.ok) assert.equal(snap.kind, 'snapshot');
    assert.equal(parseCameraUrl('file:///tmp/cam.jpg').ok, false);
    assert.equal(parseCameraUrl('http://user:pass@192.168.1.40/snap').ok, false);
  });
});
