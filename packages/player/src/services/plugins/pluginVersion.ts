import lt from 'semver/functions/lt';

/**
 * Refuse to replace an installed plugin with an older release. A registry
 * compromise should not be able to roll a plugin back to a version with a
 * known escape or a weaker hash pin.
 */
export const assertNoDowngrade = (
  pluginId: string,
  installedVersion: string | undefined,
  remoteVersion: string,
): void => {
  if (!installedVersion) {
    return;
  }
  if (lt(remoteVersion, installedVersion)) {
    throw new Error(
      `refusing to downgrade ${pluginId} from ${installedVersion} to ${remoteVersion}`,
    );
  }
};
