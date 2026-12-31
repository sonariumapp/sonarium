# plugin permissions

plugins declare capabilities in `package.json` under `nuclear.permissions`.
the host enforces them; they are no longer informational.

## model

- `network` or `network:*` - unrestricted network through `api.Http.fetch`
- `network:api.example.com,*.cover.example` - only those hosts. loopback is
  always allowed for the local stream server. ports are ignored.
- `library`, `history`, `favorites`, `playlists`, `downloads`, `storage`,
  `credentials`, `shell`, `playback`, `queue`, `providers`, `streaming`,
  `metadata`, `lyrics`, `dashboard`, `discovery`, `events`, `navigation`,
  `views`, `discord-presence` - domain grants. prefixed forms such as
  `history:read` are treated as the base domain.
- a missing or empty `permissions` list is legacy: all capabilities are
  allowed except `discord-presence`, which must always be declared explicitly.
  existing registry plugins (YouTube, SoundCloud, metadata, dashboard,
  playlists) serialize `"permissions": []`, so treating empty as default-deny
  broke their network and playback access. this legacy full-access contract is
  kept only for those manifests; new plugins should declare `none` or an
  explicit list.
- `"permissions": ["none"]` opts into default-deny (no network, no guarded
  domain grants). a new plugin that wants the strict model declares `none` or
  its explicit capability list.

`api.Ytdlp` needs unrestricted `network`; a host-scoped plugin is denied.

## enforcement

`createPluginAPI` parses the manifest and wraps every host domain:

- `api.Http` checks the network policy before the strict offline gate.
- `api.Ytdlp` requires unrestricted `network`.
- `api.Queue`, `api.Playback`, `api.Favorites`, `api.Playlists`,
  `api.History`, `api.Shell`, `api.Providers`, `api.Streaming`,
  `api.Metadata`, `api.Lyrics`, `api.Dashboard`, `api.Discovery`, `api.Events`,
  `api.Navigation`, `api.Views` and `api.DiscordPresence` each require their
  matching domain grant.
- provider registration is per plugin: a plugin cannot overwrite a provider id
  owned by another plugin or the host, and cannot unregister a provider it did
  not register itself.
- `api.Settings.getGlobal`/`setGlobal` require `storage` and only accept
  `core.*` or the calling plugin's own `plugin.<id>.*` namespace. secrets,
  integration credentials and privacy switches are blocked for every plugin,
  including legacy `[]` and plugins with `storage`: `core.privacy.*`,
  `core.plugins.*`, `core.integrations.*`, ids matching
  secret/token/password/credential/api-key/cookie, and definitions whose widget
  is `password` or format is `token`. a plugin cannot read another plugin's
  namespace or disable strict offline mode.
- unknown permissions are ignored for grants and reported as manifest warnings.
- a denied call throws `PluginCapabilityError` with
  `plugin-capability-denied` and logs the plugin id.

the plugin worker blocks the raw bridge, storage, DOM, messaging, prototype
chain and dynamic import surfaces before plugin code runs. capability grants
are enforced on the host side of the worker RPC and are a second, independent
layer. load and hook requests have a timeout that terminates the worker, and
failed loads/unloads/reloads clear settings, widgets and custom views and
release providers/subscriptions.

raw/MCP view plugins run in a sandboxed iframe with an opaque origin (no
`allow-same-origin`), a strict frame CSP without `unsafe-eval` or network
connects, and a narrow postMessage API allowlist (Navigation and Playback only;
settings, HTTP, views and other domains throw). messages are authenticated by
source/origin plus a per-mount nonce and validated before the host calls the
guarded API, so declared capabilities still apply. the view iframe is same-
WebView-process containment, not process isolation. worker-hosted plugins still
cannot call `api.Views.register` (`plugin-view-host-unavailable`); component
views created inside the worker need a source-based bridge before they can run
in the sandbox.

## tests

`pluginPermissions.test.ts` covers legacy access, explicit domains, scoped
hosts, wildcards, loopback and malformed URLs. `createPluginAPI.test.ts` covers
every guarded host domain, provider ownership and global secret/privacy
restrictions. `pluginWorkerIsolation.test.ts` covers the hostile worker escape
fixture (bridge/network/storage/DOM/dynamic-import/view attempts, prototype
chain lockdown and non-JSON results); `pluginWorkerHost.test.ts` covers
lifecycle/provider/event RPC and timeouts; `PluginLoader.test.ts` covers load
timeout cleanup; `pluginSettingsLifecycle.test.ts` covers settings/widget/view
cleanup. `viewSandbox.test.ts` and `viewSandboxIsolation.test.ts` cover the
view iframe CSP, message validation, hostile DOM/bridge/storage/settings
probes and legitimate Navigation/Playback actions; `mcp-views.test.tsx` covers
raw view registration as a sandboxed iframe. the installed plugin card shows
the declared permissions.

## still open

- registry metadata should carry a permissions version so legacy plugins can
  be migrated off the empty/missing-field contract to `none` + explicit grants;
  missing and empty lists still mean legacy full access for compatibility
- per-plugin download/storage quotas
- signed permission changes (a permission must not silently expand on update)
- phase 3 follow-up: raw/MCP view plugins are now sandboxed in an opaque-origin
  iframe with a narrow postMessage API; worker-hosted component views still
  cannot register (`api.Views.register` rejected) and need a source/component
  bridge. the iframe and the logic worker still share the WebView process, not
  a separate process/origin boundary, so both remain containment only and
  untrusted third-party plugins are not safe yet. no device WebView run of the
  view sandbox has been recorded; tests are vm/jsdom only
