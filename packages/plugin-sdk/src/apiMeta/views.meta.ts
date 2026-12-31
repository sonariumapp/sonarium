import type { DomainMeta } from './meta';

export const ViewsAPIMeta: DomainMeta = {
  description: 'Adds views to the left sidebar of the player.',
  methods: {
    register: {
      name: 'register',
      description:
        'Adds a view to the left sidebar. To replace a view, call register again with the same id. The view opens at /plugin/bridge/<viewId>. source is one TSX module. Set export on a route to the name of the export to show there. If export is not set, the default export shows. The props of each component are { params, api }. Raw views execute in a sandboxed iframe with an opaque origin; api exposes Navigation and Playback over postMessage, plus theme tokens and playback state. The module can import react, a minimal subset of @nuclearplayer/ui (Button and basic layout primitives), and @nuclearplayer/plugin-sdk types; DOM, storage, network and the Tauri/Android bridge are not available.',
      params: [{ name: 'view', type: 'RawViewDefinition' }],
      returns: 'void',
    },
    unregister: {
      name: 'unregister',
      description:
        'Removes the view with this id. If the view is open, the dashboard opens.',
      params: [{ name: 'id', type: 'string' }],
      returns: 'void',
    },
  },
};
