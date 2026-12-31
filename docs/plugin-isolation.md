# plugin isolation

logic plugin code executes in a dedicated Web Worker; raw view plugin code
executes in a sandboxed iframe with an opaque origin. legacy page-realm
component views remain for internal/test callers only. this note is the threat
model and the current implementation.

## today

### logic plugins (phase 2 hardened)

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
  with permanent non-configurable throwing proxies on the worker global and on
  every prototype in its chain (`DedicatedWorkerGlobalScope`,
  `WorkerGlobalScope`, `EventTarget`). a plugin that gets the raw global (for
  example through a timer callback's `this`) cannot read unshadowed WebIDL
  methods through `Object.getPrototypeOf(globalThis)`. critical names fail
  closed if a shadow cannot be installed.
- the compiled plugin is loaded as a module from a short-lived `blob:` URL.
  CSP has no `'unsafe-eval'`; `eval`/`Function` are blocked by the webview CSP
  (not by a sandbox shadow). the injected plugin wrapper shadows the
  restricted globals with a narrow `window` shim (timers, `URL`,
  `TextEncoder`/`TextDecoder`, `AbortController`, `crypto.getRandomValues`,
  `performance.now`, `atob`/`btoa`, `structuredClone`, console) and throwing
  proxies for everything else.
- the plugin wrapper rewrites dynamic `import()` and `import.meta` to a
  rejecting stub before plugin code executes, and the bootstrap global is
  deleted before the plugin module runs. esbuild compiles plugin TS/JS to
  CommonJS (`require` shim only), so dynamic imports cannot load a `blob:` or
  `data:` module with raw worker globals. the source rewrite is a containment
  layer, not a formal JS parser, and runs on every plugin entry path.
- load and lifecycle work is bounded: `PluginLoader` times out the whole load
  (compile, worker start, `onLoad`) and disposes the worker on timeout;
  `PluginWorkerHost` also times out worker start and hook requests, terminates
  the worker and rejects pending calls. late worker messages after dispose are
  ignored. failed loads clear settings, widgets and custom views; unload and
  reload terminate the worker, release subscriptions and unregister providers.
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
  check; every host domain is behind a capability grant (`providers`,
  `streaming`, `metadata`, `lyrics`, `dashboard`, `discovery`, `events`,
  `queue`, `playback`, `favorites`, `playlists`, `history`, `shell`,
  `navigation`, `views`, `discord-presence`), and global settings need
  `storage` plus secret/privacy restrictions. provider registration is scoped
  so one plugin cannot overwrite or unregister another provider.
  `["permissions": ["none"]]` is default-deny; a missing or empty permissions
  list stays on the explicit legacy full-access contract (except
  `discord-presence`) while the ecosystem migrates
  (`docs/plugin-permissions.md`).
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
  postMessage/addEventListener, location, dynamic `import()`, capability-gated
  APIs, views/widgets and non-JSON results. unit tests also cover
  prototype-chain shadowing and the dynamic import source rewrite.

### view plugins (phase 3 iframe host)

- `hydrateView` for `RawViewDefinition` validates the definition and compiles
  the TSX with esbuild transform to CommonJS on the host. it does not import,
  evaluate or render the module in the app page. the compiled source is stored
  in `CustomViewDefinition.sandbox.code`; `ViewOutlet` renders a
  `SandboxedViewFrame` instead of a page React component.
- the frame is `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer">`
  with `srcDoc`. there is no `allow-same-origin`, so the document has an opaque
  origin: it has no access to app localStorage/cookies, parent DOM, Tauri
  internals or `window.SonariumAndroid`. the parent CSP keeps `frame-src 'self'`
  for the srcdoc frame; the frame document adds its own meta CSP:
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';
  img-src data: blob:; font-src 'none'; connect-src 'none'; media-src 'none';
  frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`.
  no `unsafe-eval` is allowed in either policy. dynamic `import()` is rewritten
  by esbuild's transform (`supported: { 'dynamic-import': false }`), and
  `new Function`/`eval` fail under CSP.
- plugin source runs through a strict wrapper (`"use strict"`) with parameters
  that shadow `window`, `self`, `globalThis`, `parent`, `top`, `frames`,
  `document`, `navigator`, `location`, storage, network, messaging,
  WebAssembly and bridge names (`SonariumAndroid`, `SonariumChallenge`, `ipc`,
  `__TAURI__`, `__TAURI_INTERNALS__`). allowed window primitives are timers,
  `URL`, text encoding, `AbortController`, `console`, base64, `structuredClone`,
  `crypto.getRandomValues`/`randomUUID` and `performance.now`; everything else
  throws `ViewSandboxIsolationError`. top-level `this` is undefined.
- React 18 and ReactDOM production UMD are inlined into the frame as base64
  assets and run inside the frame; the module `require` shim provides `react`,
  `react/jsx-runtime`, `@nuclearplayer/plugin-sdk` types/stubs and a minimal
  `@nuclearplayer/ui` shim (`Button`, `Card`, `Input`, `Badge`). full
  `@nuclearplayer/ui` components and Tailwind class compilation are not
  available inside the frame yet; views should use inline styles or theme CSS
  variables (`var(--background)`, `var(--foreground)`, ...).
- the postMessage protocol (`services/plugins/viewSandboxProtocol.ts`,
  `viewSandboxHost.ts`) uses a channel name plus a per-mount nonce. the parent
  accepts only `event.source === iframe.contentWindow` and
  `event.origin === 'null'`; the frame accepts only `event.source ===
  window.parent` and the matching nonce. malformed envelopes, wrong nonce/view
  ids, unknown methods and invalid arguments are dropped.
- the frame API is a narrow proxy over postMessage with an allowlist:
  `Navigation` (`navigate`, `back`, `forward`, `current`) and `Playback`
  (`getState`, transport actions, seek, volume, mute, shuffle, repeat).
  settings, HTTP, views, providers, shell and every other host domain are
  throwing proxies; `Settings.getGlobal`/`setGlobal` and secrets are not
  reachable. host-side capability checks still run before the allowed host
  method is called. arguments are copied to plain JSON with depth/node/size
  limits; navigation only accepts app paths starting with `/` (not `//` or
  backslashes); playback setters validate finite numbers/booleans/repeat mode.
- parent-to-frame state carries theme token snapshots (`VIEW_SANDBOX_THEME_TOKENS`
  read from the app's computed CSS variables) and playback snapshots
  (`{ status, seek, duration }`). the frame applies tokens as CSS variables and
  notifies local `Playback.subscribe` listeners. updates come from the
  `soundStore` subscription and document theme attribute mutations.
- lifecycle and cleanup: each route/export gets a fresh nonce and iframe;
  unmount or navigation destroys the iframe, posts a `dispose` message, removes
  the parent message listener, disconnects theme/playback subscriptions and
  rejects pending API calls in the frame. view load has an 8 second timeout
  with an inline error + retry state; plugin/thrown errors still go through
  `handleCustomViewCrash` (unregister + toast). plugin unload/reload clears
  views via `clearPluginArtifacts` and unmounts the frame.
- tests: `viewSandbox.test.ts` covers document/CSP generation, hydration
  validation, protocol validation and host call/cleanup;
  `viewSandboxIsolation.test.ts` runs a hostile plugin in a `node:vm` realm
  with string code generation disabled and probes parent DOM, top/parent,
  localStorage/sessionStorage, document, fetch/XHR, Android/Tauri/ipc bridges,
  `window.eval`/`new Function`, clipboard and `api.Settings`, then boots the
  generated runtime to verify `Navigation.navigate` round-trips over
  postMessage and theme/playback state updates apply. `mcp-views.test.tsx`
  covers raw view registration and iframe attributes; `pluginCsp.test.ts`
  enforces the parent CSP directives. these are jsdom/vm tests, not a device
  WebView run.

### view plugins and remaining risk

- **worker-hosted component views remain blocked:** `api.Views.register` from
  the logic worker is still rejected with `plugin-view-host-unavailable`.
  existing community plugins that pass a React component created inside the
  worker cannot be moved into the iframe yet: the component closes over the
  worker's API object and cannot cross the JSON postMessage boundary. they need
  either a source-based `RawViewDefinition` registration path or a view
  component bridge inside the worker. until then their views do not execute at
  all (safer than running in the page) and the manifest view capability only
  gates the bridge/page host path.
- **legacy page-realm component views:** `CustomViewDefinition.routes[].component`
  without `sandbox` still renders in a page React tree. today only tests and
  internal/trusted callers register those; no worker-hosted plugin code can
  reach that path. keep it that way; do not expose page component registration
  to third-party plugins.
- **view iframe residual risk:** the sandboxed iframe is an opaque origin and
  has a strict CSP, but it still shares the Android WebView process with the
  app (not a separate process), has no CPU/memory quota, and depends on the
  WebView enforcing sandbox/CSP correctly. a browser-engine exploit or a future
  CSP regression could escape containment. third-party raw views are safer than
  page-realm views, but are still not a substitute for process isolation for
  untrusted code; keep the curated registry and treat plugin code as untrusted
  input.
- **logic-worker residual risk:** the prototype-chain and dynamic-import routes
  above are blocked, but the worker is still same-origin and not a separate
  process or origin. a plugin can still spin the worker or allocate memory
  (no CPU/memory quota), attempt engine-level exploits, or benefit from a
  future code path that runs plugin source outside the wrapper or compiler
  rewrite. phase-2 worker isolation is a containment layer, not an OS security
  boundary against a determined plugin. do not ship untrusted third-party
  plugins without a stronger sandbox (cross-origin iframe/worker with
  `blob:` removed from `script-src`, a separate process, or an interpreter)
  and never treat plugin execution as safe for secrets. strict offline and the
  native network gates do not protect a WebView script that has already escaped
  to raw worker globals.
- **tooling residual risk:** `script-src blob:` is broader than no blob
  origin; it is needed to load compiled logic plugin modules without `eval`.
  the view iframe no longer uses blob modules in the page, but main-page script
  injection could still create blob modules; the app has no untrusted HTML
  injection path today.
- **raw view UI compatibility:** the iframe runtime only ships a minimal UI
  shim, no full `@nuclearplayer/ui`, no Tailwind class compiler, no settings/
  HTTP/provider APIs and async-only Navigation/Playback proxies. existing
  raw/MCP views using `Button` and `Navigation.navigate` work; richer views
  need migration to theme CSS variables/inline styles and the narrow API.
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
   playback state. their DOM never touches the app DOM. **done for raw/MCP
   views; worker-hosted component views still blocked (see above).**
3. **capabilities are enforced by the host**, not by the plugin. declared
   permissions become grants: `network:<hosts>`, `library:read`,
   `history:read`, `favorites:read`, `playlists:read`, `downloads:read`,
   `storage`, and per-domain host grants listed in
   `docs/plugin-permissions.md`. default deny (`none`), with the legacy
   empty-list compatibility contract called out above.
4. **signed metadata.** the registry publishes an ed25519 signature over the
   plugin entry and the zip hash. the app pins the registry public key, checks
   the signature before install and before auto-update, and refuses rollback
   to an older version.
5. **malicious fixture** in the test suite proves file, bridge, network and
   view escapes fail. logic worker fixture and view sandbox fixture are in
   place (vm/jsdom tests; no device WebView run recorded yet).

## phases

- phase 1: shadow the page globals, block raw network and dynamic code, add a
  denial test. superseded by phase 2 for logic plugins.
- phase 2: logic plugins moved to a worker with typed RPC, host capability
  checks and a JSON-only boundary; CSP `unsafe-eval` removed and the
  `Function` shadow/`new Function` evaluator deleted; prototype-chain
  lockdown, dynamic-import rewrite, host domain grants and load/hook timeouts
  added. done (containment, not process/origin isolation).
- phase 3: move view plugins to a sandboxed iframe. raw/MCP view source
  sandbox done; worker-hosted component view registration still blocked.
- phase 4: signed registry. done: `sonarium-plugins` signs `plugins.json`
  into `plugins.json.sig`, and the app verifies the ed25519 signature against a
  pinned key before it trusts any `downloadUrl` or `sha256`. the registry
  refuses a lower version on auto-update. rollback protection for manual
  installs and a security scan in ci are still open.

## rules

- do not claim isolation before a hostile fixture fails to escape.
- no plugin ships with a capability it did not declare.
- the curated registry stays the only install source.
