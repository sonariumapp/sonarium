import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { PlaylistsView } from '../../views/Playlists';

const normalizeOptionalParam = (value: unknown): string | undefined => {
  const first = Array.isArray(value) ? value[0] : value;
  if (typeof first === 'string') {
    return first;
  }
  if (typeof first === 'number' && Number.isFinite(first)) {
    return String(first);
  }
  if (typeof first === 'boolean') {
    return String(first);
  }
  return undefined;
};

export const playlistsSearchSchema = z.object({
  folder: z.preprocess(normalizeOptionalParam, z.string().optional()),
});

export const Route = createFileRoute('/playlists/')({
  component: PlaylistsView,
  validateSearch: playlistsSearchSchema,
});
