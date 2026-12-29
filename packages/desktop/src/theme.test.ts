import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseMachineState, seedMachineState, serializeMachineState } from './machine-state.js';
import {
  layerBedRgb,
  linuxPrefersDark,
  modelToolpathColor,
  parseThemeChoice,
  resolveTheme,
  supportToolpathColor,
  windowBackground,
} from './theme.js';

describe('theme choice', () => {
  it('defaults a missing choice to the system default', () => {
    assert.equal(parseThemeChoice(undefined), 'system');
    assert.equal(seedMachineState().theme, 'system');
    assert.equal(parseMachineState(null).theme, 'system');
  });

  it('keeps light, dark, and system across a save', () => {
    for (const theme of ['light', 'dark', 'system'] as const) {
      const saved = parseMachineState(serializeMachineState({ ...seedMachineState(), theme }));
      assert.equal(saved.theme, theme);
    }
  });

  it('follows the system only when that choice is selected', () => {
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('system', false), 'light');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('dark', false), 'dark');
  });

  it('uses a light bed and window when the resolved theme is light', () => {
    assert.equal(windowBackground('dark'), '#14120f');
    assert.equal(windowBackground('light'), '#f6f1e8');
    assert.deepEqual(layerBedRgb('dark'), { r: 20, g: 18, b: 15 });
    assert.notDeepEqual(layerBedRgb('light'), layerBedRgb('dark'));
    assert.notEqual(modelToolpathColor('light'), modelToolpathColor('dark'));
    assert.notEqual(supportToolpathColor('light'), supportToolpathColor('dark'));
  });

  it('reads a Linux color-scheme or dark GTK theme', () => {
    assert.equal(linuxPrefersDark("'prefer-dark'", "'Adwaita'"), true);
    assert.equal(linuxPrefersDark("'prefer-light'", "'Adwaita-dark'"), false);
    assert.equal(linuxPrefersDark("'default'", "'Adwaita-dark'"), true);
    assert.equal(linuxPrefersDark("'default'", "'Adwaita'"), false);
  });
});
