import { usePluginStore } from '../../stores/pluginStore';
import { useStartupStore } from '../../stores/startupStore';
import { errorMessage } from '../../utils/errorMessage';
import { isAndroidRuntime } from '../../utils/runtime';
import { isLowEndDevice } from '../deviceTier';
import { providersHost } from '../providersHost';
import { createPluginAPI } from './createPluginAPI';
import { checkAndUpdatePlugins } from './pluginAutoUpdate';
import { ensureDefaultPlugins } from './pluginDefaults';
import { isManagedPluginPath } from './pluginDir';
import { withRegistryIcon } from './pluginIcon';
import { PluginLoader } from './PluginLoader';
import {
  getRegistryEntry,
  listRegistryEntries,
  setRegistryEntryWarnings,
} from './pluginRegistry';
import {
  archiveAndUnregisterPluginSettings,
  clearPluginArtifacts,
} from './pluginSettingsLifecycle';

const PLUGIN_LOAD_TIMEOUT_MS = 15_000;

export const withTimeout = async <T>(
  task: Promise<T>,
  label: string,
  timeoutMs = PLUGIN_LOAD_TIMEOUT_MS,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([task, timeout]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
};

const runWithConcurrency = async <T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> => {
  let next = 0;
  const runners = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await worker(item);
      }
    },
  );
  await Promise.all(runners);
};

export const hydratePluginsFromRegistry = async (): Promise<void> => {
  useStartupStore.getState().startStartup();
  const now = Date.now();
  try {
    const entries = (await listRegistryEntries()).sort(
      (a, b) =>
        new Date(a.installedAt).getTime() - new Date(b.installedAt).getTime(),
    );

    const isAndroid = isAndroidRuntime();

    // Compile in parallel with a small cap: one plugin at a time made startup
    // scale with the number of installed plugins. Three keeps esbuild-wasm and
    // the phone's memory in check; low-end phones compile one at a time so the
    // wasm heap and CPU do not fight the first frame.
    const pluginConcurrency = isLowEndDevice() ? 1 : 3;
    await runWithConcurrency(entries, pluginConcurrency, async (entry) => {
      if (isAndroid && entry.id === 'nuclear-mini-player') {
        return;
      }
      const pluginLoadStartTime = Date.now();
      try {
        // TODO: Support non-managed paths (dev plugins)
        if (!(await isManagedPluginPath(entry.path))) {
          return;
        }
        const loader = new PluginLoader(entry.path);
        const metadata = withRegistryIcon(
          await loader.loadMetadata(),
          entry.icon,
        );
        const api = createPluginAPI(
          metadata.id,
          metadata.displayName,
          metadata.permissions,
        );
        // A plugin with a broken entry can hang its TypeScript compile forever.
        // Time it out so one bad plugin cannot block startup or the rest of the
        // registry.
        const { instance } = await withTimeout(
          loader.load(api),
          `Plugin ${entry.id}`,
        );
        // Warnings persisted from an earlier failed pass are stale once the
        // plugin loads cleanly; only show warnings from this manifest pass.
        const warnings = loader.getWarnings() ?? [];
        usePluginStore.setState((state) => ({
          plugins: {
            ...state.plugins,
            [entry.id]: {
              metadata,
              path: entry.path,
              enabled: false,
              warning: warnings.length > 0,
              warnings,
              installationMethod: entry.installationMethod,
              originalPath: entry.originalPath,
              instance,
              api,
            },
          },
        }));
        if (entry.enabled) {
          await usePluginStore.getState().enablePlugin(entry.id);
        } else {
          archiveAndUnregisterPluginSettings(entry.id);
        }
        // The plugin loaded cleanly this pass, so warnings persisted by an
        // earlier failed attempt are stale; clear them.
        try {
          await setRegistryEntryWarnings(entry.id, []);
        } catch (error) {
          console.warn(
            `Could not clear plugin warnings for ${entry.id}`,
            error,
          );
        }
      } catch (error) {
        if (!usePluginStore.getState().plugins[entry.id]) {
          clearPluginArtifacts(entry.id);
        }
        const message = errorMessage(error);
        try {
          const current = await getRegistryEntry(entry.id);
          const merged = Array.from(
            new Set([...(current?.warnings ?? []), message]),
          );
          await setRegistryEntryWarnings(entry.id, merged);
        } catch (registryError) {
          console.warn(
            `Could not persist plugin warning for ${entry.id}`,
            registryError,
          );
        }
      } finally {
        const pluginLoadFinishTime = Date.now();
        useStartupStore
          .getState()
          .setPluginDuration(
            entry.id,
            pluginLoadFinishTime - pluginLoadStartTime,
          );
      }
    });
  } catch (error) {
    console.error('Plugin bootstrap failed', error);
  } finally {
    // Resolve once all persisted providers had a chance to register; a failed
    // registry read still settles the built-in providers.
    providersHost.resolveActiveOnBootstrap();
    // The dashboard skeleton depends on this flag; never leave startup stuck
    // because one registry read or plugin path probe failed.
    const startupFinishTime = Date.now();
    useStartupStore.getState().finishStartup(startupFinishTime - now);
  }

  void ensureDefaultPlugins();
  schedulePluginUpdateCheck();
};

// Auto-update is not needed to show the app. Let startup and the first
// interaction settle, then check the registry on an idle frame. The timeout
// keeps the check from being postponed forever on a busy phone.
const schedulePluginUpdateCheck = (): void => {
  const run = () => {
    void checkAndUpdatePlugins().catch((error) => {
      console.warn('Plugin update check failed', error);
    });
  };
  const lowEnd = isLowEndDevice();
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: lowEnd ? 30_000 : 15_000 });
    return;
  }
  setTimeout(run, lowEnd ? 10_000 : 5_000);
};
