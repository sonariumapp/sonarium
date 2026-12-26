import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { PlaylistImport } from '../../views/PlaylistImport/PlaylistImport';

// A hand-edited import link may omit url or duplicate it. Normalize to one
// string so the route renders its empty/error state instead of throwing into
// the root error boundary.
const normalizeQueryParam = (value: unknown): string => {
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
  return '';
};

export const playlistImportSearchSchema = z.object({
  url: z.preprocess(normalizeQueryParam, z.string()).default(''),
});

export const Route = createFileRoute('/playlists/import/$providerId')({
  component: PlaylistImport,
  validateSearch: playlistImportSearchSchema,
});
