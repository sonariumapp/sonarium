import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { Search } from '../views/Search/Search';

// Search params arrive from hand-edited URLs, deep links and plugins, so
// malformed or duplicate params must degrade instead of throwing a ZodError
// into the root error boundary.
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

export const searchParamsSchema = z.object({
  q: z.preprocess(normalizeQueryParam, z.string()).default(''),
});

export const Route = createFileRoute('/search')({
  component: Search,
  validateSearch: searchParamsSchema,
});
