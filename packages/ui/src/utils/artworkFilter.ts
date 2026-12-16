/**
 * WebView artwork requests bypass the JS/native HTTP guards once an image URL
 * reaches an `<img>` element. The app configures this filter to drop URLs that
 * strict offline mode blocks; the default identity keeps Storybook and tests
 * unchanged.
 */
export type ArtworkUrlFilter = (
  url: string | null | undefined,
) => string | undefined;

const identityFilter: ArtworkUrlFilter = (url) => url ?? undefined;

let activeFilter: ArtworkUrlFilter = identityFilter;

export const setArtworkUrlFilter = (filter?: ArtworkUrlFilter): void => {
  activeFilter = filter ?? identityFilter;
};

export const applyArtworkUrlFilter = (
  url: string | null | undefined,
): string | undefined => activeFilter(url);
