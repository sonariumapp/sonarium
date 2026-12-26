import { describe, expect, it } from 'vitest';

import { searchParamsSchema } from './search';

describe('searchParamsSchema', () => {
  it('accepts navigation with no params and defaults q to an empty string', () => {
    // The dashboard "Search Music" button navigates to /search with no
    // search params. This used to throw a ZodError (min(1) vs default(''))
    // and take the whole route tree down.
    expect(searchParamsSchema.parse({})).toEqual({ q: '' });
  });

  it('accepts a query string without throwing on absurd lengths', () => {
    expect(searchParamsSchema.parse({ q: 'daft punk' })).toEqual({
      q: 'daft punk',
    });
    expect(() =>
      searchParamsSchema.parse({ q: 'x'.repeat(5000) }),
    ).not.toThrow();
  });

  it('normalizes duplicate and non-string params instead of throwing', () => {
    expect(searchParamsSchema.parse({ q: ['first', 'second'] })).toEqual({
      q: 'first',
    });
    expect(searchParamsSchema.parse({ q: [42, 43] })).toEqual({ q: '42' });
    expect(searchParamsSchema.parse({ q: ['x'] })).toEqual({ q: 'x' });
    expect(searchParamsSchema.parse({ q: [''] })).toEqual({ q: '' });
    expect(searchParamsSchema.parse({ q: 42 })).toEqual({ q: '42' });
    expect(searchParamsSchema.parse({ q: true })).toEqual({ q: 'true' });
    expect(searchParamsSchema.parse({ q: null })).toEqual({ q: '' });
  });
});
