# plugin isolation

logic plugin code executes in a dedicated Web Worker; view plugins still render
in the app page. this note is the threat model and the current implementation.

## today

### logic plugins (phase 2 done)

- `PluginLoader` compiles the plugin bundle on the host (esbuild-wasm) and
  starts `PluginWorkerHost`, which creates a module worker from
  `services/plugins/pluginWorker.ts`.
- the worker entry captures the native `postMessage`/`addEventListener`
  channel and benign primitives (`URL`, `TextEncoder`, timers, crypto
  randomness, console) in closures, then calls `lockdownWorkerGlobals` before
  any plugin code runs. network, storage, DOM, messaging, wasm and Tauri/Android
  bridge names (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`,
  `Worker`, `importScripts`, `postMessage`, `addEventListener`, `indexedDB`,
  `caches`, `WebAssembly`, `localStorage`, `document`, `window`,
  `SonariumAndroid`, `SonariumChallenge`, `ipc`, `__TAURI*`, ...) are replaced
  with permanent non-configurable throwing proxies.
- the compiled plugin is loaded as a module from a short-lived `blob:` URL.
  CSP has no `'unsafe-eval'`; `eval`/`Function` are blocked by the webview CSP
  (not by a sandbox shadow). the injected plugin wrapper also shadows the
  restricted globals with a narrow `window` shim (timers, `URL`,
  `TextEncoder`/`TextDecoder`, `AbortController`, `crypto.getRandomValues`,
  `performance.now`, `atob`/`btoa`, `structuredClone`, console) and throwing
  proxies for everything else.
- all host interaction goes through the typed RPC messages in
  `services/plugins/pluginRpc.ts`: lifecycle hooks, `api.*` calls,
  subscriptions, and provider registration/invocation. every payload is
  validated and copied to plain JSON; functions, class instances, symbols,
  cycles and non-finite numbers are rejected rather than crossing the boundary.
- the worker builds a compatibility shim for the current `NuclearPluginAPI`
  surface (`Settings`, `Providers`, `Queue`, `Streaming`, `Metadata`, `Http`,
  `Ytdlp`, `Favorites`, `Logger`, `Dashboard`, `Discovery`, `Playback`,
  `Playlists`, `Events`, `Shell`, `Lyrics`, `Navigation`, `History`).
  providers register metadata and method names; the host keeps a provider proxy
  whose methods call back into the worker over RPC, so provider results and
  arguments are plain JSON as well.
- `api.Http` still routes through the host guard and strict offline/privacy
  check; `api.Ytdlp`, `api.Shell`, `api.History`, `api.Favorites`,
  `api.Playlists` and global settings stay behind host-enforced capability
  grants. `["permissions": ["none"]]` is default-deny; a missing or empty
  permissions list stays on the explicit legacy full-access contract while the
  ecosystem migrates (`docs/plugin-permissions.md`).
- `api.Views.register`/`unregister` and `Settings.registerWidget` are not
  available in the logic worker; they fail with
  `plugin-view-host-unavailable` / `plugin-widget-host-unavailable`.
  providers keep working; sync host queries (`Providers.list`/`get`,
  `Navigation.current`) return promises over RPC, and `PlaylistProvider.matchesUrl`
  is invoked asynchronously by the app's two playlist-import call sites.
- CSP: `script-src` no longer has `'unsafe-eval'`; it keeps `'wasm-unsafe-eval'`
  for esbuild-wasm compilation and adds `blob:` for the worker/view module
  imports, with `worker-src 'self'`. `pluginCsp.test.ts` enforces the directive
  and checks the evaluator files for `new Function`/`eval`.
- the hostile fixture test (`pluginWorkerIsolation.test.ts`) runs a plugin that
  probes window/Tauri bridge access, realm `Function` tricks, raw
  fetch/XHR/WebSocket/EventSource/Worker, storage, cookies/document,
  postMessage/addEventListener, location, capability-gated APIs, views/widgets
  and non-JSON results.

### view plugins and remaining risk (phase 3 not done)

- **known logic-worker escape surface:** the worker lockdown shadows own
  properties on `globalThis` (`fetch`, `postMessage`, `indexedDB`, ...), but
  it does not remove WebIDL prototype methods reachable through
  `Object.getPrototypeOf(globalThis)` and it still permits dynamic `import()`
  of `blob:`/`data:` module sources inside the same worker realm. a hostile
  plugin can use prototype access and/or an imported module to reach the
  unshadowed worker primitives, so phase-2 worker isolation is not a
  same-origin boundary against a determined plugin. do not ship untrusted
  third-party plugins without a stronger sandbox (cross-origin iframe/worker
  with `blob:` removed from `script-src`, a separate process, or an
  interpreter) and never treat plugin execution as safe for secrets. keep
  only trusted plugins installed until that host lands; strict offline and
  the native network gates do not protect a WebView script that has already
  escaped to raw worker globals.
- custom view sources (`hydrateView` for `RawViewDefinition`) and view
  components still run in the app page and render React into the app DOM.
  `hydrateView` no longer uses `new Function`/eval (it imports transformed
  source as a `blob:` module), but it has no iframe sandbox yet: view plugin
  code has the page realm's `document`, `window`, storage, network and bridge
  access (`window.SonariumAndroid`, Tauri internals). it is not isolated.
- `api.Views.register` from a worker-hosted logic plugin is rejected until the
  view host exists, so existing plugins that ship custom views need phase 3.
- the worker is same-origin, not a separate process/OS sandbox. it removes
  direct DOM/Tauri bridge access but has no CPU/memory quota; a hostile plugin
  can still spin the worker or allocate memory and can attempt engine-level
  exploits. CSP and browser/WebView process isolation remain the outer boundary.
- `script-src blob:` is broader than no blob origin; it is needed to load
  compiled plugin/view modules without `eval`. main-page script injection could
  also create blob modules; the app has no untrusted HTML injection path today.
- registry entries are curated and hash-pinned (ed25519 signature + sha-256),
  and the store asks before installing, but logic plugins still run with the
  capability set the host grants them.

## threat model

a plugin must not be able to, without an explicit capability:

- read or write app files, the tauri/Android bridge, or other plugins' data
- read the library, history, favorites, credentials or downloads metadata
- make network requests outside its declared hosts
- inject markup outside its own view slot
- call `eval`, open windows, or navigate the app

## target

1. **logic plugins run in a worker**, not the page. providers (streaming,
   metadata, lyrics, dashboard, playlists, discovery) talk to the host over a
   typed message channel; results are plain JSON. **done**
2. **view plugins run in a sandboxed iframe** with a strict CSP, no
   `allow-same-origin`, and a postMessage contract for theme tokens and
   playback state. their DOM never touches the app DOM. **open**
3. **capabilities are enforced by the host**, not by the plugin. declared
   permissions become grants: `network:<hosts>`, `library:read`,
   `history:read`, `favorites:read`, `playlists:read`, `downloads:read`,
   `storage:<quota>`. default deny (with the legacy empty-list compatibility
   contract called out above).
4. **signed metadata.** the registry publishes an ed25519 signature over the
   plugin entry and the zip hash. the app pins the registry public key, checks
   the signature before install and before auto-update, and refuses rollback
   to an older version.
5. **malicious fixture** in the test suite proves file, bridge, network and
   view escapes fail. logic worker fixture is in place; view fixture waits for
   the iframe host.

## phases

- phase 1: shadow the page globals, block raw network and dynamic code, add a
  denial test. superseded by phase 2 for logic plugins.
- phase 2: logic plugins moved to a worker with typed RPC, host capability
  checks and a JSON-only boundary; CSP `unsafe-eval` removed and the
  `Function` shadow/`new Function` evaluator deleted. done.
- phase 3: move view plugins to a sandboxed iframe.
- phase 4: signed registry. done: `sonarium-plugins` signs `plugins.json`
  into `plugins.json.sig`, and the app verifies the ed25519 signature against a
  pinned key before it trusts any `downloadUrl` or `sha256`. the registry
  refuses a lower version on auto-update. rollback protection for manual
  installs and a security scan in ci are still open.

## rules

- do not claim isolation before a hostile fixture fails to escape.
- no plugin ships with a capability it did not declare.
- the curated registry stays the only install source.
