import { Link } from '@tanstack/react-router';
import { FC, ReactNode } from 'react';

import { cn } from '../../utils';
import { Tooltip } from '../Tooltip/Tooltip';
import { useSidebarCompact } from './SidebarCompactContext';

type SidebarNavigationItemProps = {
  icon: ReactNode;
  label: string;
  isSelected?: boolean;
  to?: string;
  onClick?: () => void;
};

const MaybeNavLink: FC<{
  to?: string;
  isSelected?: boolean;
  children: (isSelected: boolean) => ReactNode;
}> = ({ to, isSelected = false, children }) => {
  if (to) {
    return <Link to={to}>{({ isActive }) => children(isActive)}</Link>;
  }
  return <>{children(isSelected)}</>;
};

export const SidebarNavigationItem: FC<SidebarNavigationItemProps> = ({
  icon,
  label,
  isSelected,
  to,
  onClick,
}) => {
  const isCompact = useSidebarCompact();
  const itemClassName = (active: boolean) =>
    cn(
      'flex w-full items-center overflow-hidden rounded-md border-(length:--border-width)',
      {
        'cursor-pointer': onClick,
        'surface-primary border-border font-bold': active,
        'border-transparent': !active,
        // 44px tap row on phones (R-03); desktop rails keep density.
        'max-md:min-h-11': !isCompact,
      },
    );
  const content = (
    <>
      <div className="flex size-8 shrink-0 items-center justify-center">
        {icon}
      </div>
      <span
        className={cn(
          'text-sm whitespace-nowrap transition-opacity duration-150',
          {
            'opacity-0': isCompact,
            'opacity-100': !isCompact,
          },
        )}
      >
        {label}
      </span>
    </>
  );

  return (
    <MaybeNavLink to={to} isSelected={isSelected}>
      {(active) => (
        <Tooltip content={label} side="right" disabled={!isCompact}>
          {onClick ? (
            <button
              type="button"
              onClick={onClick}
              data-testid="sidebar-navigation-item"
              className={itemClassName(active)}
            >
              {content}
            </button>
          ) : (
            <div
              data-testid="sidebar-navigation-item"
              className={itemClassName(active)}
            >
              {content}
            </div>
          )}
        </Tooltip>
      )}
    </MaybeNavLink>
  );
};
