import type { DomainMeta } from './meta';

export const DiscordPresenceAPIMeta: DomainMeta = {
  description:
    'Publish now-playing Rich Presence to Discord through the host. Requires the explicit discord-presence permission; the host owns the Discord application id and native integration.',
  methods: {
    getStatus: {
      name: 'getStatus',
      description:
        'Get host Discord Rich Presence availability, connection state, application id and current owner.',
      params: [],
      returns: 'DiscordPresenceStatus',
    },
    setNowPlaying: {
      name: 'setNowPlaying',
      description:
        'Publish or update now-playing presence for the calling plugin. The last plugin to publish becomes the owner.',
      params: [{ name: 'snapshot', type: 'DiscordPresenceSnapshot' }],
      returns: 'void',
    },
    clear: {
      name: 'clear',
      description:
        'Clear Discord presence if the calling plugin currently owns it. Idempotent.',
      params: [],
      returns: 'void',
    },
  },
};
