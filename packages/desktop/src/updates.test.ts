import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  availableVersionMessage,
  currentVersionMessage,
  defaultUpdateSettings,
  isGitHubReleaseUrl,
  isNewerVersion,
  missingUpdateFilesMessage,
  parseUpdateSettings,
  serializeUpdateSettings,
} from './updates.js';

describe('optional updates', () => {
  it('starts with looking for a new version turned off', () => {
    assert.equal(defaultUpdateSettings().lookOnOpen, false);
    assert.equal(parseUpdateSettings(null).lookOnOpen, false);
    assert.equal(parseUpdateSettings('').lookOnOpen, false);
    assert.equal(parseUpdateSettings('{').lookOnOpen, false);
    assert.equal(parseUpdateSettings({ lookOnOpen: false }).lookOnOpen, false);
    assert.equal(parseUpdateSettings({ lookOnOpen: 'yes' }).lookOnOpen, false);
  });

  it('keeps the setting on only after it is turned on', () => {
    const saved = parseUpdateSettings(serializeUpdateSettings({ lookOnOpen: true }));
    assert.equal(saved.lookOnOpen, true);
  });

  it('treats the current GitHub release as not newer', () => {
    assert.equal(isNewerVersion('v0.1.0', '0.1.0'), false);
    assert.equal(isNewerVersion('0.1.0', '0.1.0'), false);
    assert.equal(isNewerVersion('0.0.9', '0.1.0'), false);
  });

  it('notices a later release', () => {
    assert.equal(isNewerVersion('v0.1.1', '0.1.0'), true);
    assert.equal(isNewerVersion('0.2.0', '0.1.0'), true);
  });

  it('says plainly when there is no newer release', () => {
    assert.equal(currentVersionMessage('0.1.0'), "You're on the latest version (0.1.0).");
  });

  it('names a newer release without jargon', () => {
    assert.equal(availableVersionMessage('v0.2.0'), 'NodeStudio 0.2.0 is available.');
    assert.match(missingUpdateFilesMessage('v0.2.0'), /Download it from the release page/);
  });

  it('opens only the NodeStudio GitHub releases pages', () => {
    assert.equal(isGitHubReleaseUrl('https://github.com/NodeGeeks/node-studio/releases'), true);
    assert.equal(isGitHubReleaseUrl('https://github.com/NodeGeeks/node-studio/releases/tag/v0.1.0'), true);
    assert.equal(isGitHubReleaseUrl('https://example.com/NodeGeeks/node-studio/releases'), false);
    assert.equal(isGitHubReleaseUrl('https://github.com/other/repo/releases'), false);
  });
});
