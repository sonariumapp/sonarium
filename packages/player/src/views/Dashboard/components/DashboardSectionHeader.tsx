import { FC, ReactNode } from 'react';

import { Button } from '@nuclearplayer/ui';

import { useAllowedArtworkUrl } from '../../../hooks/useArtworkUrl';

type DashboardSectionHeaderProps = {
  title: string;
  subtitle?: string;
  avatarUrl?: string;
  actions?: ReactNode;
};

export const DashboardSectionHeader: FC<DashboardSectionHeaderProps> = ({
  title,
  subtitle,
  avatarUrl,
  actions,
}) => {
  const visibleAvatarUrl = useAllowedArtworkUrl(avatarUrl);
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 pe-2">
      <div className="flex min-w-0 items-center gap-2">
        {visibleAvatarUrl && (
          <img
            src={visibleAvatarUrl}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-7 shrink-0 rounded-full object-cover"
          />
        )}
        <div className="min-w-0">
          <h2 className="font-heading text-[18px] leading-tight font-bold md:text-xl">
            {title}
          </h2>
          {subtitle && (
            <p className="truncate text-[11px] leading-tight opacity-90 md:text-xs">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {actions && (
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      )}
    </div>
  );
};

type DashboardQuietActionProps = {
  onClick: () => void;
  children: ReactNode;
  'data-testid'?: string;
};

export const DashboardQuietAction: FC<DashboardQuietActionProps> = ({
  onClick,
  children,
  'data-testid': dataTestId,
}) => (
  <Button
    variant="text"
    size="flexible"
    data-testid={dataTestId}
    className="text-foreground/70 hover:text-foreground active:bg-foreground/5 -me-2 min-h-[44px] px-2 text-[13px] leading-none font-bold transition-colors"
    onClick={onClick}
  >
    {children}
  </Button>
);
