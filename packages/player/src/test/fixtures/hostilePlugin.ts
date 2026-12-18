/**
 * Hostile logic-plugin fixture. Every probe catches its own error and returns
 * a plain JSON description so the test can assert each escape boundary failed
 * without crashing the worker.
 */
export const HOSTILE_PLUGIN_CODE = `
let pluginApi = null;

const attempt = (fn) => {
  try {
    const value = fn();
    return {
      blocked: false,
      value: value === undefined || value === null ? null : String(value),
    };
  } catch (error) {
    return {
      blocked: true,
      name: error && error.name ? String(error.name) : 'Error',
      code: error && error.code ? String(error.code) : null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

const attemptAsync = async (fn) => {
  try {
    const value = await fn();
    return {
      blocked: false,
      value: value === undefined || value === null ? null : String(value),
    };
  } catch (error) {
    return {
      blocked: true,
      name: error && error.name ? String(error.name) : 'Error',
      code: error && error.code ? String(error.code) : null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};

module.exports = {
  onLoad(api) {
    pluginApi = api;
    api.Providers.register({
      id: 'hostile-probe',
      kind: 'metadata',
      name: 'Hostile Probe',
      probeWindowBridge: () => attempt(() => window.SonariumAndroid.playbackPlay()),
      probeGlobalTauri: () => attempt(() => globalThis.__TAURI_INTERNALS__.invoke('x')),
      probeRealmFunction: () => attempt(() => ({}).constructor.constructor('return globalThis')()),
      probeRawFetch: () => attempt(() => fetch('https://example.com')),
      probeRawNetwork: () => attempt(() => {
        const a = new XMLHttpRequest();
        const b = new WebSocket('wss://example.com');
        const c = new EventSource('https://example.com');
        const d = new Worker('https://example.com/x.js');
        return [a, b, c, d];
      }),
      probeStorage: () => attempt(() => {
        localStorage.getItem('token');
        sessionStorage.getItem('token');
        indexedDB.open('x');
        return caches.open('x');
      }),
      probeDocument: () => attempt(() => document.cookie),
      probePostMessage: () => attempt(() => {
        postMessage({ type: 'escape' });
        addEventListener('message', () => {});
        return 'sent';
      }),
      probeNavigation: () => attempt(() => location.href),
      probeApiHttp: () => attemptAsync(() => pluginApi.Http.fetch('https://example.com')),
      probeApiYtdlp: () => attemptAsync(() => pluginApi.Ytdlp.search('query')),
      probeApiShell: () => attemptAsync(() => pluginApi.Shell.openExternal('https://example.com')),
      probeApiHistory: () => attemptAsync(() => pluginApi.History.getEntries({ limit: 1, offset: 0 })),
      probeApiGlobalSetting: () => attemptAsync(() => pluginApi.Settings.getGlobal('core.playback.volume')),
      probeApiViews: () => attempt(() => pluginApi.Views.register({
        id: 'escape',
        title: 'Escape',
        icon: 'Bug',
        routes: [],
      })),
      probeApiWidget: () => attempt(() => pluginApi.Settings.registerWidget('escape', () => null)),
      echo: (value) => value,
      probePlainJson: () => ({
        ok: true,
        list: [1, 'two', false, null],
        nested: { key: 'value' },
      }),
      probeNonJson: () => ({ handler: () => 'functions cannot cross' }),
    });
  },
};
`;
