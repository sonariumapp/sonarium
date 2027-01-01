import type { FC } from 'react';

import { useTranslation } from '@nuclearplayer/i18n';
import { Button, Dialog } from '@nuclearplayer/ui';

type DuplicateTracksDialogProps = {
  isOpen: boolean;
  duplicateCount: number;
  trackTitle?: string;
  playlistName: string;
  onClose: () => void;
  onAddAnyway: () => void | Promise<void>;
  onSkipDuplicates: () => void | Promise<void>;
};

export const DuplicateTracksDialog: FC<DuplicateTracksDialogProps> = ({
  isOpen,
  duplicateCount,
  trackTitle,
  playlistName,
  onClose,
  onAddAnyway,
  onSkipDuplicates,
}) => {
  const { t } = useTranslation('playlists');
  const { t: tCommon } = useTranslation('common');

  return (
    <Dialog.Root isOpen={isOpen} onClose={onClose}>
      <Dialog.Title>
        {t('duplicates.title', { count: duplicateCount })}
      </Dialog.Title>
      <Dialog.Description>
        {t('duplicates.message', {
          count: duplicateCount,
          title: trackTitle ?? '',
          playlist: playlistName,
        })}
      </Dialog.Description>
      <Dialog.Actions>
        <Dialog.Close>{tCommon('actions.cancel')}</Dialog.Close>
        <Button
          variant="tertiary"
          onClick={() => void onSkipDuplicates()}
          data-testid="duplicate-tracks-skip"
        >
          {t('duplicates.skipDuplicates')}
        </Button>
        <Button
          onClick={() => void onAddAnyway()}
          data-testid="duplicate-tracks-add-anyway"
        >
          {t('duplicates.addAnyway')}
        </Button>
      </Dialog.Actions>
    </Dialog.Root>
  );
};
