const USER_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export interface AssetPrefixes {
  snapshots: string;
  artifacts: string;
}

export const defaultAssetPrefixes: AssetPrefixes = {
  snapshots: 'snapshots/',
  artifacts: 'artifacts/',
};

/**
 * Object keys for one signed-in user. The id is the Cognito sub.
 * Callers do not choose the key, so a request cannot point at another prefix.
 */
export function projectKeys(userId: string, prefixes: AssetPrefixes = defaultAssetPrefixes): { projectKey: string; meshKey: string } {
  if (userId === 'anonymous' || userId.length > 128 || !USER_ID.test(userId)) {
    throw new Error('Project storage needs a signed-in user.');
  }
  if (prefixes.snapshots.includes('..') || prefixes.artifacts.includes('..')) {
    throw new Error('Asset prefixes are not valid.');
  }
  const snapshots = prefixes.snapshots.endsWith('/') ? prefixes.snapshots : `${prefixes.snapshots}/`;
  const artifacts = prefixes.artifacts.endsWith('/') ? prefixes.artifacts : `${prefixes.artifacts}/`;
  return {
    projectKey: `${snapshots}${userId}/project.nodestudio`,
    meshKey: `${artifacts}${userId}/mesh.stl`,
  };
}
