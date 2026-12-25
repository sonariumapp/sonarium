import { useNavigate, useParams } from '@tanstack/react-router';
import { Loader2, PackageX } from 'lucide-react';
import { FC, useMemo } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import type { MetadataProvider } from '@nuclearplayer/plugin-sdk';
import { Button, EmptyState, ScrollableArea } from '@nuclearplayer/ui';

import { providersHost } from '../../services/providersHost';
import { useStartupStore } from '../../stores/startupStore';
import { ARTIST_WIDGETS, groupWidgets } from './artistWidgets';

type ArtistProps = Record<string, never>;

export const Artist: FC<ArtistProps> = () => {
  const { t } = useTranslation('artist');
  const navigate = useNavigate();
  const { providerId, artistId } = useParams({
    from: '/artist/$providerId/$artistId',
  });
  const isStartingUp = useStartupStore((state) => state.isStartingUp);

  const provider = useMemo(() => {
    return providersHost.get<MetadataProvider>(providerId, 'metadata');
  }, [providerId]);

  if (!provider && isStartingUp) {
    return (
      <ScrollableArea className="surface-background" data-testid="artist-view">
        <div className="flex flex-1 items-center justify-center py-16">
          <Loader2 className="size-6 animate-spin opacity-50" />
        </div>
      </ScrollableArea>
    );
  }

  if (!provider) {
    return (
      <ScrollableArea className="surface-background" data-testid="artist-view">
        <EmptyState
          data-testid="artist-provider-missing"
          icon={<PackageX size={48} />}
          title={t('unavailableTitle')}
          description={t('unavailableDescription')}
          className="flex-1"
          action={
            <Button
              onClick={() => {
                void navigate({ to: '/search', search: { q: '' } });
              }}
            >
              {t('searchAgain')}
            </Button>
          }
        />
      </ScrollableArea>
    );
  }

  const declared = provider.artistMetadataCapabilities;
  const capabilities = new Set(
    declared && declared.length > 0
      ? declared
      : ARTIST_WIDGETS.map((widget) => widget.capability),
  );

  const activeWidgets = ARTIST_WIDGETS.filter((widget) =>
    capabilities.has(widget.capability),
  );

  const widgetGroups = groupWidgets(activeWidgets);

  return (
    <ScrollableArea
      className="surface-background"
      viewportClassName="[&>*]:shrink-0"
    >
      {widgetGroups.map((group) => {
        if (group.entries.length === 1) {
          const SingleWidget = group.entries[0].component;
          return (
            <SingleWidget
              key={group.key}
              providerId={providerId}
              artistId={artistId}
            />
          );
        }

        return (
          <div
            key={group.key}
            className="mx-4 mb-4 flex flex-col gap-4 md:flex-row"
          >
            {group.entries.map(({ capability, component: Widget, width }) => (
              <div key={capability} className={width}>
                <Widget providerId={providerId} artistId={artistId} />
              </div>
            ))}
          </div>
        );
      })}
    </ScrollableArea>
  );
};
