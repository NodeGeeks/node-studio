/** GitHub Releases that NodeStudio checks. Tags are v0.1.0 and later. */
export const updateFeed = {
  owner: 'NodeGeeks',
  repo: 'node-studio',
  releasesUrl: 'https://github.com/NodeGeeks/node-studio/releases',
  latestApiUrl: 'https://api.github.com/repos/NodeGeeks/node-studio/releases/latest',
} as const;

export type UpdatePhase =
  | 'idle'
  | 'checking'
  | 'current'
  | 'available'
  | 'needs-download-page'
  | 'downloading'
  | 'ready'
  | 'error';

export interface UpdateSettings {
  /** Off until the person turns it on. */
  lookOnOpen: boolean;
}

export interface UpdateStatus {
  phase: UpdatePhase;
  currentVersion: string;
  latestVersion: string | null;
  message: string;
  canDownload: boolean;
  canInstall: boolean;
  canOpenRelease: boolean;
}

export function defaultUpdateSettings(): UpdateSettings {
  return { lookOnOpen: false };
}

export function parseUpdateSettings(raw: unknown): UpdateSettings {
  if (raw === null || raw === undefined || raw === '') return defaultUpdateSettings();
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return defaultUpdateSettings();
    }
  }
  if (typeof value !== 'object' || value === null) return defaultUpdateSettings();
  const lookOnOpen = 'lookOnOpen' in value ? value.lookOnOpen : undefined;
  return { lookOnOpen: lookOnOpen === true };
}

export function serializeUpdateSettings(settings: UpdateSettings): string {
  return JSON.stringify({ lookOnOpen: settings.lookOnOpen === true });
}

export function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '');
}

function versionParts(value: string): [number, number, number] | null {
  const match = normalizeVersion(value).match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** True when `latest` is a higher release than `current`. */
export function isNewerVersion(latest: string, current: string): boolean {
  const next = versionParts(latest);
  const installed = versionParts(current);
  if (!next || !installed) return false;
  for (let index = 0; index < 3; index += 1) {
    const left = next[index] ?? 0;
    const right = installed[index] ?? 0;
    if (left > right) return true;
    if (left < right) return false;
  }
  return false;
}

export function currentVersionMessage(currentVersion: string): string {
  return `You're on the latest version (${normalizeVersion(currentVersion)}).`;
}

export function availableVersionMessage(latestVersion: string): string {
  return `NodeStudio ${normalizeVersion(latestVersion)} is available.`;
}

export function missingUpdateFilesMessage(latestVersion: string): string {
  return `NodeStudio ${normalizeVersion(latestVersion)} is available. This copy cannot install it automatically. Download it from the release page.`;
}

export function checkFailedMessage(): string {
  return 'Could not check for a new version. Try again later.';
}

export function idleStatus(currentVersion: string): UpdateStatus {
  return {
    phase: 'idle',
    currentVersion: normalizeVersion(currentVersion),
    latestVersion: null,
    message: '',
    canDownload: false,
    canInstall: false,
    canOpenRelease: false,
  };
}

export function isGitHubReleaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'github.com' &&
      (parsed.pathname === '/NodeGeeks/node-studio/releases' ||
        parsed.pathname.startsWith('/NodeGeeks/node-studio/releases/'))
    );
  } catch {
    return false;
  }
}
