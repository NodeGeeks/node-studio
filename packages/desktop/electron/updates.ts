import { app, BrowserWindow, dialog, shell, type WebContents } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import electronUpdater from 'electron-updater';
import {
  availableVersionMessage,
  checkFailedMessage,
  currentVersionMessage,
  idleStatus,
  isGitHubReleaseUrl,
  isNewerVersion,
  missingUpdateFilesMessage,
  normalizeVersion,
  parseUpdateSettings,
  serializeUpdateSettings,
  updateFeed,
  type UpdateSettings,
  type UpdateStatus,
} from '../src/updates';

const { autoUpdater } = electronUpdater;

let configured = false;
let downloaded = false;
let availableVersion: string | null = null;

function settingsPath(): string {
  return join(app.getPath('userData'), 'update-settings.json');
}

function parentWindow(sender?: WebContents): BrowserWindow | undefined {
  if (sender) return BrowserWindow.fromWebContents(sender) ?? undefined;
  return BrowserWindow.getAllWindows()[0];
}

async function ask(sender: WebContents | undefined, message: string, detail: string): Promise<boolean> {
  const parent = parentWindow(sender);
  const options = {
    type: 'question' as const,
    buttons: ['Not now', 'Continue'],
    defaultId: 0,
    cancelId: 0,
    title: 'NodeStudio',
    message,
    detail,
  };
  const result = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
  return result.response === 1;
}

function unsignedNote(): string {
  if (process.platform === 'win32' || process.platform === 'darwin') {
    return ' This Windows or Mac build is unsigned, so the computer may ask you to confirm.';
  }
  return '';
}

function configureUpdater(): void {
  if (configured) return;
  configured = true;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.setFeedURL({
    provider: 'github',
    owner: updateFeed.owner,
    repo: updateFeed.repo,
  });
}

async function readLatestReleaseVersion(): Promise<string | null> {
  const response = await fetch(updateFeed.latestApiUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'NodeStudio',
    },
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { tag_name?: unknown };
  return typeof body.tag_name === 'string' ? normalizeVersion(body.tag_name) : null;
}

function status(partial: Omit<UpdateStatus, 'currentVersion'> & { currentVersion?: string }): UpdateStatus {
  return {
    currentVersion: normalizeVersion(app.getVersion()),
    ...partial,
  };
}

export async function readUpdateSettings(): Promise<UpdateSettings> {
  try {
    return parseUpdateSettings(await readFile(settingsPath(), 'utf8'));
  } catch {
    return parseUpdateSettings(null);
  }
}

export async function writeUpdateSettings(settings: UpdateSettings): Promise<UpdateSettings> {
  const next = parseUpdateSettings(settings);
  await writeFile(settingsPath(), serializeUpdateSettings(next), 'utf8');
  return next;
}

export async function checkForAppUpdates(): Promise<UpdateStatus> {
  const currentVersion = normalizeVersion(app.getVersion());
  downloaded = false;
  availableVersion = null;

  let latestVersion: string | null = null;
  try {
    latestVersion = await readLatestReleaseVersion();
  } catch {
    latestVersion = null;
  }

  if (latestVersion && !isNewerVersion(latestVersion, currentVersion)) {
    return status({
      phase: 'current',
      latestVersion,
      message: currentVersionMessage(currentVersion),
      canDownload: false,
      canInstall: false,
      canOpenRelease: false,
    });
  }

  if (!app.isPackaged) {
    if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
      return status({
        phase: 'needs-download-page',
        latestVersion,
        message: missingUpdateFilesMessage(latestVersion),
        canDownload: false,
        canInstall: false,
        canOpenRelease: true,
      });
    }
    if (!latestVersion) {
      return status({
        phase: 'error',
        latestVersion: null,
        message: checkFailedMessage(),
        canDownload: false,
        canInstall: false,
        canOpenRelease: true,
      });
    }
  }

  configureUpdater();
  try {
    const result = await autoUpdater.checkForUpdates();
    const found = result?.updateInfo?.version ? normalizeVersion(result.updateInfo.version) : null;
    if (found && isNewerVersion(found, currentVersion)) {
      availableVersion = found;
      return status({
        phase: 'available',
        latestVersion: found,
        message: availableVersionMessage(found),
        canDownload: true,
        canInstall: false,
        canOpenRelease: true,
      });
    }
    if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
      return status({
        phase: 'needs-download-page',
        latestVersion,
        message: missingUpdateFilesMessage(latestVersion),
        canDownload: false,
        canInstall: false,
        canOpenRelease: true,
      });
    }
    return status({
      phase: 'current',
      latestVersion: latestVersion ?? currentVersion,
      message: currentVersionMessage(currentVersion),
      canDownload: false,
      canInstall: false,
      canOpenRelease: false,
    });
  } catch {
    if (latestVersion && isNewerVersion(latestVersion, currentVersion)) {
      return status({
        phase: 'needs-download-page',
        latestVersion,
        message: missingUpdateFilesMessage(latestVersion),
        canDownload: false,
        canInstall: false,
        canOpenRelease: true,
      });
    }
    if (latestVersion && !isNewerVersion(latestVersion, currentVersion)) {
      return status({
        phase: 'current',
        latestVersion,
        message: currentVersionMessage(currentVersion),
        canDownload: false,
        canInstall: false,
        canOpenRelease: false,
      });
    }
    return status({
      phase: 'error',
      latestVersion,
      message: checkFailedMessage(),
      canDownload: false,
      canInstall: false,
      canOpenRelease: true,
    });
  }
}

export async function downloadAppUpdate(sender: WebContents): Promise<UpdateStatus> {
  if (!availableVersion) {
    const checked = await checkForAppUpdates();
    if (checked.phase !== 'available') return checked;
  }
  const latestVersion = availableVersion;
  if (!latestVersion) {
    return status({
      phase: 'error',
      latestVersion: null,
      message: checkFailedMessage(),
      canDownload: false,
      canInstall: false,
      canOpenRelease: true,
    });
  }

  const accepted = await ask(
    sender,
    `Download NodeStudio ${latestVersion}?`,
    `NodeStudio will not download a new version until you say so.${unsignedNote()}`,
  );
  if (!accepted) {
    return status({
      phase: 'available',
      latestVersion,
      message: availableVersionMessage(latestVersion),
      canDownload: true,
      canInstall: false,
      canOpenRelease: true,
    });
  }

  configureUpdater();
  try {
    await autoUpdater.downloadUpdate();
    downloaded = true;
    return status({
      phase: 'ready',
      latestVersion,
      message: `NodeStudio ${latestVersion} is ready to install.`,
      canDownload: false,
      canInstall: true,
      canOpenRelease: true,
    });
  } catch {
    downloaded = false;
    return status({
      phase: 'needs-download-page',
      latestVersion,
      message: missingUpdateFilesMessage(latestVersion),
      canDownload: false,
      canInstall: false,
      canOpenRelease: true,
    });
  }
}

export async function installAppUpdate(sender: WebContents): Promise<UpdateStatus> {
  const latestVersion = availableVersion;
  if (!downloaded || !latestVersion) {
    return status({
      phase: 'error',
      latestVersion,
      message: 'Download the new version before installing it.',
      canDownload: Boolean(latestVersion),
      canInstall: false,
      canOpenRelease: true,
    });
  }

  const accepted = await ask(
    sender,
    `Install NodeStudio ${latestVersion} and restart?`,
    `NodeStudio will not install a new version until you say so.${unsignedNote()}`,
  );
  if (!accepted) {
    return status({
      phase: 'ready',
      latestVersion,
      message: `NodeStudio ${latestVersion} is ready to install.`,
      canDownload: false,
      canInstall: true,
      canOpenRelease: true,
    });
  }

  try {
    autoUpdater.quitAndInstall(false, true);
    return status({
      phase: 'ready',
      latestVersion,
      message: `Installing NodeStudio ${latestVersion}…`,
      canDownload: false,
      canInstall: false,
      canOpenRelease: true,
    });
  } catch {
    return status({
      phase: 'needs-download-page',
      latestVersion,
      message:
        process.platform === 'darwin'
          ? `This Mac build is unsigned, so NodeStudio cannot install the update itself. Download NodeStudio ${latestVersion} from the release page.`
          : missingUpdateFilesMessage(latestVersion),
      canDownload: false,
      canInstall: false,
      canOpenRelease: true,
    });
  }
}

export async function openReleasePage(url?: string): Promise<void> {
  const target =
    url && isGitHubReleaseUrl(url)
      ? url
      : availableVersion
        ? `${updateFeed.releasesUrl}/tag/v${availableVersion}`
        : updateFeed.releasesUrl;
  if (!isGitHubReleaseUrl(target)) {
    throw new Error('Refusing to open a URL that is not a NodeStudio release page.');
  }
  await shell.openExternal(target);
}

export function currentIdleStatus(): UpdateStatus {
  return idleStatus(app.getVersion());
}

export async function checkOnOpenIfEnabled(): Promise<UpdateStatus | null> {
  const settings = await readUpdateSettings();
  if (!settings.lookOnOpen) return null;
  return checkForAppUpdates();
}
