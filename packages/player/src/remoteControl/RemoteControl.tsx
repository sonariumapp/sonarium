import { useNavigate } from '@tanstack/react-router';
import { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import type { Track } from '@nuclearplayer/model';
import { SonariumJam } from '@nuclearplayer/ui';

import { lyricsRoute } from './remoteRoutes';
import { SearchDrawerContent } from './SearchDrawerContent';
import { useRemoteActions } from './useRemoteActions';
import { useRemoteSearch } from './useRemoteSearch';
import { useRemoteState } from './useRemoteState';

const RemoteControl: FC = () => {
  const { t } = useTranslation('remote');
  const { t: tMobile } = useTranslation('mobile');
  const { t: tQueue } = useTranslation('queue');
  const state = useRemoteState();
  const actions = useRemoteActions();
  const search = useRemoteSearch();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="jam-queue-page">
      <SonariumJam.Header
        connectionStatus={state.connectionStatus}
        connectionStatusLabels={{
          connecting: t('connection.connecting'),
          connected: t('connection.connected'),
          reconnecting: t('connection.reconnecting'),
          failed: t('connection.failed'),
        }}
      >
        <SonariumJam.SearchBar
          value={search.query}
          onChange={search.setQuery}
          labels={{ placeholder: t('search.placeholder') }}
        />
      </SonariumJam.Header>
      <SonariumJam.Content>
        {state.hasQueue && state.currentTrack && (
          <SonariumJam.NowPlaying
            title={state.currentTrack.title}
            artist={state.currentTrack.artist}
            coverUrl={state.currentTrack.coverUrl}
            isLoading={state.isLoading}
            onLyricsClick={() => {
              void navigate({ to: lyricsRoute.to });
            }}
            labels={{ lyrics: t('lyrics.open') }}
          />
        )}
        {state.hasQueue && (
          <SonariumJam.Controls
            isPlaying={state.isPlaying}
            isLoading={state.isLoading}
            shuffleActive={state.settings.shuffle}
            repeatMode={state.settings.repeat}
            isDiscoveryActive={state.settings.discovery}
            progress={state.progress}
            elapsedSeconds={state.elapsedSeconds}
            remainingSeconds={state.remainingSeconds}
            labels={{
              shuffle: tMobile('common.shuffle'),
              previous: tMobile('common.previous'),
              play: tMobile('common.playPause'),
              pause: tMobile('common.playPause'),
              next: tMobile('common.nextTrack'),
              repeat: tMobile('common.repeat'),
              seek: tMobile('player.seek'),
            }}
            {...actions}
          />
        )}
        <SonariumJam.Queue
          items={state.queue.items}
          currentItemId={state.queue.currentItemId}
          onRemove={actions.onRemoveFromQueue}
          labels={{
            upNext: t('queue.upNext'),
            title: t('queue.emptyTitle'),
            subtitle: t('queue.emptySubtitle'),
            remove: tQueue('actions.remove'),
          }}
        />
        <SonariumJam.SearchDrawer
          open={search.query.length > 0}
          onBackdropClick={() => search.setQuery('')}
        >
          <SearchDrawerContent
            isError={search.isError}
            isSuccess={search.isSuccess}
            tracks={search.tracks}
            onAdd={(track: Track) => {
              actions.onAddToQueue(track);
              search.setQuery('');
            }}
          />
        </SonariumJam.SearchDrawer>
      </SonariumJam.Content>
    </div>
  );
};

export default RemoteControl;
