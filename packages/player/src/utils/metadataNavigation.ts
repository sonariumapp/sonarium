import { providersHost } from '../services/providersHost';

export type EntitySource = {
  provider?: string;
  id?: string;
};

export const isRegisteredMetadataProvider = (
  providerId: string | undefined,
): boolean => Boolean(providerId && providersHost.get(providerId, 'metadata'));

/**
 * Synthetic sources (personalized feed `deezer-rec`/`itunes-rec`, local and
 * offline entries, legacy imports) are not metadata providers. Opening an
 * artist/album page for them leads to a dead provider route, so callers should
 * fall back to a name search instead.
 */
export const hasNavigableMetadataSource = (
  source: EntitySource | undefined,
): source is Required<EntitySource> =>
  Boolean(
    source?.id &&
    source.provider &&
    isRegisteredMetadataProvider(source.provider),
  );
