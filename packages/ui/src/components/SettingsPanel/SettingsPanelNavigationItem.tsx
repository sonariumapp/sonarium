import { FC, ReactNode } from 'react';

import { cn } from '../../utils';
import { Button } from '../Button';

type SettingsPanelNavigationItemProps = {
  id: string;
  label: string;
  icon?: ReactNode;
  isActive: boolean;
  onClick: () => void;
  layout?: 'pill' | 'tile';
};

export const SettingsPanelNavigationItem: FC<
  SettingsPanelNavigationItemProps
> = ({ id, label, icon, isActive, onClick, layout = 'pill' }) => (
  <Button
    data-testid={`settings-navigation-item-${id}`}
    onClick={onClick}
    variant={isActive ? 'default' : 'text'}
    size="default"
    className={cn(
      'h-11 w-full shrink-0 gap-2 px-3 py-2 text-sm md:h-10 md:w-full md:justify-start md:px-4 md:py-2',
      layout === 'tile'
        ? 'min-h-[58px] flex-col justify-center gap-1 px-1 py-2 text-center text-[10px] leading-tight font-semibold whitespace-normal md:min-h-0 md:flex-row md:justify-start md:gap-2 md:px-4 md:text-sm md:font-normal md:whitespace-nowrap'
        : 'justify-center whitespace-nowrap md:justify-start',
    )}
  >
    {icon && (
      <span className="shrink-0 [&>svg]:size-5 md:[&>svg]:size-4">{icon}</span>
    )}
    {label}
  </Button>
);
