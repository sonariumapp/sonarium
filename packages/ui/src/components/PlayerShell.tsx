import { ComponentProps, FC } from 'react';

import { cn } from '../utils';
import { WallpaperLayer } from './Wallpaper';

type PlayerShellProps = ComponentProps<'div'>;

export const PlayerShell: FC<PlayerShellProps> = ({
  children,
  className,
  ...props
}) => {
  return (
    <div
      className={cn(
        // The bottom nav owns the gesture inset (its surface must paint behind
        // the handle); only the status bar stays as shell padding.
        'grid h-dvh w-screen max-w-full grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] overflow-hidden ps-[var(--safe-area-inset-left,env(safe-area-inset-left))] pe-[var(--safe-area-inset-right,env(safe-area-inset-right))] pt-[var(--safe-area-inset-top,env(safe-area-inset-top))]',
        className,
      )}
      {...props}
    >
      <WallpaperLayer />
      {children}
    </div>
  );
};
