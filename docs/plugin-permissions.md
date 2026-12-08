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
- an empty or missing list is legacy: all capabilities are allowed and a
  warning is logged. this keeps old registry plugins working while new plugins
  move to explicit grants.

`api.Ytdlp` needs unrestricted `network`; a host-scoped plugin is denied.

## enforcement

`createPluginAPI` parses the manifest and wraps the hosts:

- `api.Http` checks the network policy before the strict offline gate.
- `api.History`, `api.Favorites`, `api.Playlists` and `api.Shell` require their
  domain grant.
- a denied call throws `PluginCapabilityError` with
  `plugin-capability-denied` and logs the plugin id.

the sandbox still blocks the raw bridge, storage and global fetch. capability
grants are a second, independent layer.

## tests

`pluginPermissions.test.ts` covers legacy access, scoped hosts, wildcards,
loopback and malformed URLs. `pluginSandbox.test.ts` covers the bridge/network
escape attempts. the installed plugin card shows the declared permissions.

## still open

- registry metadata should carry a permissions version so new installs can be
  default-deny without breaking legacy plugins
- per-plugin download/storage quotas
- signed permission changes (a permission must not silently expand on update)
