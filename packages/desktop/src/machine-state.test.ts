import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMachineState, seedMachineState, serializeMachineState } from './machine-state.js';
import { defaultMslaProfile, seedLibrary } from './profiles.js';

describe('machine state first run', () => {
  it('asks for a job when nothing is saved yet', () => {
    const fresh = parseMachineState(null);
    assert.equal(fresh.job, null);
    assert.equal(fresh.advanced, false);
    assert.equal(fresh.graphOpen, false);
    assert.equal(fresh.theme, 'system');
    assert.equal(seedMachineState().job, null);
    assert.equal(seedMachineState().filamentSupports.enabled, false);
    assert.equal(seedMachineState().filamentSupports.thicknessMm, 0.4);
    assert.equal(seedMachineState().termsAcceptedVersion, null);
    assert.equal(fresh.termsAcceptedVersion, null);
  });

  it('keeps a chosen job across launches and does not ask again', () => {
    const saved = parseMachineState(
      serializeMachineState({
        ...seedMachineState(),
        job: 'resin',
        library: { ...seedLibrary(), activeId: defaultMslaProfile.id },
      }),
    );
    assert.equal(saved.job, 'resin');
    const again = parseMachineState(serializeMachineState(saved));
    assert.equal(again.job, 'resin');
    assert.equal(again.library.activeId, defaultMslaProfile.id);
  });

  it('infers a job from an older library so a returning window is not asked again', () => {
    const older = parseMachineState({
      version: 1,
      library: seedLibrary(),
      link: { host: '', port: 7125, cameraUrl: '' },
    });
    assert.equal(older.job, 'filament');
  });

  it('keeps asking when a fresh window saved a library before a job was chosen', () => {
    const pending = parseMachineState(serializeMachineState(seedMachineState()));
    assert.equal(pending.job, null);
  });
});
