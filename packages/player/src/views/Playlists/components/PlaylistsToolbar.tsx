import { ArrowLeft, FilterIcon, Plus } from 'lucide-react';
import { type FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { Button, Input } from '@nuclearplayer/ui';

import type { PlaylistSortBy, SortDirection } from '../hooks/usePlaylistSort';
import { useCreatePlaylistContext } from '../PlaylistsContext';
import { CreateFolderButton } from './CreateFolderButton';
import { ImportPlaylistMenu } from './ImportPlaylistMenu';
import { PlaylistSortSelect } from './PlaylistSortSelect';

type PlaylistsToolbarProps = {
  filter: string;
  onFilterChange: (value: string) => void;
  hasEntries: boolean;
  sortBy: PlaylistSortBy;
  onSortByChange: (sortBy: PlaylistSortBy) => void;
  sortDirection: SortDirection;
  onToggleSortDirection: () => void;
  isInFolder: boolean;
  onBack: () => void;
};

export const PlaylistsToolbar: FC<PlaylistsToolbarProps> = ({
  isInFolder,
  onBack,
  filter,
  onFilterChange,
  hasEntries,
  sortBy,
  onSortByChange,
  sortDirection,
  onToggleSortDirection,
}) => {
  const { t } = useTranslation('playlists');
  const { openCreateDialog } = useCreatePlaylistContext();

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 md:mb-4">
      {isInFolder && (
        <Button onClick={onBack} data-testid="playlists-back-button">
          <ArrowLeft size={16} />
          {t('common:actions.back')}
        </Button>
      )}
      <Button onClick={openCreateDialog} data-testid="create-playlist-button">
        <Plus size={16} />
        {t('create')}
      </Button>
      {!isInFolder && (
        <>
          <CreateFolderButton />
          <ImportPlaylistMenu />
        </>
      )}
      {hasEntries && (
        <div className="flex w-full flex-wrap items-center gap-2 md:ms-auto md:w-auto">
          <PlaylistSortSelect
            sortBy={sortBy}
            onSortByChange={onSortByChange}
            sortDirection={sortDirection}
            onToggleSortDirection={onToggleSortDirection}
          />
          <div className="inline-flex min-w-40 flex-1 items-stretch md:max-w-sm">
            <Input
              size="sm"
              value={filter}
              onChange={(event) => onFilterChange(event.target.value)}
              placeholder={t('filterPlaylists')}
              aria-label={t('filterPlaylists')}
              data-testid="filter-playlists-input"
              endAddon={
                <FilterIcon
                  className="h-4 w-4"
                  aria-hidden="true"
                  strokeWidth={3}
                />
              }
            />
          </div>
        </div>
      )}
    </div>
  );
};
