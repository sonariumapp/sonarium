# plugin isolation

the plugin system currently executes plugin code in the webview's main
context. this note is the threat model and the 1.0.0 target.

## today

- `PluginLoader.evaluateModule` runs the compiled plugin with
  `new Function('exports', 'module', 'require', ...sandbox, code)`.
- `require` is allowlisted to the plugin sdk, `@nuclearplayer/ui`, react and
  the jsx runtime.
- logic plugins are evaluated with shadowed globals from
  `services/plugins/pluginSandbox.ts`: `window`, `document`, `globalThis`,
  `localStorage`, `indexedDB`, `fetch`, `XMLHttpRequest`, `WebSocket`,
  `EventSource`, `Worker`, `Function`, `location` and the bridge names are
  either a narrow shim or a throwing accessor.
- the window shim keeps only timers, `URL`, `TextEncoder`/`TextDecoder`,
  `AbortController`, `crypto.getRandomValues`, `performance.now`, `atob`,
  `btoa`, `structuredClone` and `console`.
- raw network is blocked. plugins must use `api.Http`, which is logged and
  passes the strict offline check.
- custom view sources (`hydrateView`) still evaluate in the page, because
  they render React trees into the app and there is no iframe host yet.
- `nuclear.permissions` is enforced by the host for network scope and the
  guarded domains (`history`, `favorites`, `playlists`, `shell`, and global
  `Settings` behind `storage`). a missing or empty permissions list stays on
  the legacy full-access contract with a warning (existing registry plugins
  use `"permissions": []`); `"permissions": ["none"]` opts into default-deny.
  see `docs/plugin-permissions.md`.
- the CSP `script-src` still carries `'unsafe-eval'` because phase 1 evaluates
  plugin bundles with `new Function`. dropping it now would break every plugin
  load, not contain one. `'wasm-unsafe-eval'` is listed explicitly for
  esbuild-wasm, and `pluginCsp.test.ts` keeps the directive tied to the
  evaluator until phase 2 replaces `evaluateModule`.
- this is **not isolation**. the plugin runs in the webview realm and can
  still reach the real global through realm tricks such as
  `({}).constructor.constructor('return globalThis')()`. the shadowing stops
  accidental and low-effort escapes only.
- registry entries are curated and hash-pinned, and the store asks before
  installing, but a malicious plugin that gets in is still close to app
  compromise.

## threat model

a plugin must not be able to, without an explicit capability:

- read or write app files, the tauri bridge, or other plugins' data
- read the library, history, favorites, credentials or downloads metadata
- make network requests outside its declared hosts
- inject markup outside its own view slot
- call `eval`, open windows, or navigate the app

## target

1. **logic plugins run in a worker**, not the page. providers (streaming,
   metadata, lyrics, dashboard, playlists, discovery) talk to the host over a
   typed message channel; results are plain JSON.
2. **view plugins run in a sandboxed iframe** with a strict CSP, no
   `allow-same-origin`, and a postMessage contract for theme tokens and
   playback state. their DOM never touches the app DOM.
3. **capabilities are enforced by the host**, not by the plugin. declared
   permissions become grants: `network:<hosts>`, `library:read`,
   `history:read`, `favorites:read`, `playlists:read`, `downloads:read`,
   `storage:<quota>`. default deny.
4. **signed metadata.** the registry publishes an ed25519 signature over the
   plugin entry and the zip hash. the app pins the registry public key, checks
   the signature before install and before auto-update, and refuses rollback
   to an older version.
5. **malicious fixture** in the test suite proves file, bridge, network and
   view escapes fail.

## phases

- phase 1: shadow the page globals, block raw network and dynamic code, add a
  denial test. done, see `pluginSandbox.ts` and `pluginSandbox.test.ts`. this
  is a partial gate, not isolation.
- phase 2: move logic plugins to workers with an rpc host. keep a compatibility
  shim for the current sdk surface, then remove `'unsafe-eval'` from the CSP
  (and the sandbox `Function` shadow) in the same change.
- phase 3: move view plugins to iframes.
- phase 4: signed registry. done: `sonarium-plugins` signs `plugins.json`
  into `plugins.json.sig`, and the app verifies the ed25519 signature against a
  pinned key before it trusts any `downloadUrl` or `sha256`. the registry
  refuses a lower version on auto-update. rollback protection for manual
  installs and a security scan in ci are still open.

## rules

- do not claim isolation before a hostile fixture fails to escape.
- no plugin ships with a capability it did not declare.
- the curated registry stays the only install source.
