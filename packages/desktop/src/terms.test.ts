import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMachineState, seedMachineState, serializeMachineState } from './machine-state.js';
import {
  GROK_DISCLAIMER,
  TERMS_SECTIONS,
  TERMS_VERSION,
  termsAreCurrent,
  termsPlainText,
} from './terms.js';

describe('terms of use', () => {
  it('asks again when nothing is saved or the version changed', () => {
    assert.equal(seedMachineState().termsAcceptedVersion, null);
    assert.equal(termsAreCurrent(null), false);
    assert.equal(termsAreCurrent('0'), false);
    assert.equal(termsAreCurrent(TERMS_VERSION), true);
  });

  it('keeps an accepted terms version with the rest of the window state', () => {
    const saved = parseMachineState(
      serializeMachineState({
        ...seedMachineState(),
        termsAcceptedVersion: TERMS_VERSION,
        job: 'filament',
      }),
    );
    assert.equal(saved.termsAcceptedVersion, TERMS_VERSION);
    assert.equal(saved.job, 'filament');
    const older = parseMachineState({
      version: 1,
      library: seedMachineState().library,
      link: { host: '', port: 7125, cameraUrl: '' },
    });
    assert.equal(older.termsAcceptedVersion, null);
  });

  it('names Meshy, keeps filament and resin separate, and includes the Grok disclaimer', () => {
    const text = termsPlainText();
    assert.match(text, /Meshy/);
    assert.doesNotMatch(text, /Copilot/i);
    assert.match(text, /Filament printers/);
    assert.match(text, /Resin printers/);
    assert.match(text, /Resin has no nozzle/);
    assert.match(text, /filament nozzle rules as resin rules/);
    assert.equal(GROK_DISCLAIMER.startsWith('Most of NodeStudio was developed with Grok.'), true);
    assert.equal(TERMS_SECTIONS.length, 8);
    assert.match(text, /never bring a claim/);
    assert.match(text, /cannot be waived/);
  });
});
