# plugin permissions

plugins declare capabilities in `package.json` under `nuclear.permissions`.
the host enforces them; they are no longer informational.

## model

- `network` or `network:*` — unrestricted network through `api.Http.fetch`
- `network:api.example.com,*.cover.example` — only those hosts. loopback is
  always allowed for the local stream server. ports are ignored.
- `library`, `history`, `favorites`, `playlists`, `downloads`, `storage`,
  `credentials`, `shell` — domain grants. `history:read` is treated as
  `history`.
- a missing or empty `permissions` list is legacy: all capabilities are
  allowed and a warning is logged. existing registry plugins (YouTube,
  SoundCloud, metadata, dashboard, playlists) serialize `"permissions": []`,
  so treating empty as default-deny broke their network and playback access.
- `"permissions": ["none"]` opts into default-deny (no network, no guarded
  domain grants). a new plugin that wants the strict model declares `none` or
  its explicit capability list.

`api.Ytdlp` needs unrestricted `network`; a host-scoped plugin is denied.

## enforcement

`createPluginAPI` parses the manifest and wraps the hosts:

- `api.Http` checks the network policy before the strict offline gate.
- `api.History`, `api.Favorites`, `api.Playlists` and `api.Shell` require their
  domain grant.
- `api.Settings.getGlobal`/`setGlobal` require `storage` and cannot touch
  another plugin's `plugin.<id>.*` namespace.
- unknown permissions are ignored for grants and reported as manifest warnings.
- a denied call throws `PluginCapabilityError` with
  `plugin-capability-denied` and logs the plugin id.

the plugin worker blocks the raw bridge, storage, DOM, messaging and global
network primitives before plugin code runs. capability grants are enforced on
the host side of the worker RPC and are a second, independent layer.

## tests

`pluginPermissions.test.ts` covers legacy access, scoped hosts, wildcards,
loopback and malformed URLs. `pluginWorkerIsolation.test.ts` covers the hostile
worker escape fixture (bridge/network/storage/DOM/view attempts and non-JSON
results); `pluginWorkerHost.test.ts` covers lifecycle/provider/event RPC. the
installed plugin card shows the declared permissions.

## still open

- registry metadata should carry a permissions version so legacy plugins can
  be migrated off the empty/missing-field contract to `none` + explicit grants
- per-plugin download/storage quotas
- signed permission changes (a permission must not silently expand on update)
- phase 3 view plugin iframe isolation (view plugins still run in the page
  realm and can reach the app DOM/bridge)
