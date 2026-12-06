import { FC } from 'react';

import { cn } from '../../utils';
import { SettingsNavigationSection } from './SettingsPanel';
import { SettingsPanelNavigationItem } from './SettingsPanelNavigationItem';

type SettingsPanelNavigationSectionProps = {
  section: SettingsNavigationSection;
};

export const SettingsPanelNavigationSection: FC<
  SettingsPanelNavigationSectionProps
> = ({ section }) => {
  const isAppSection = section.id === 'app';

  return (
    <div
      data-testid={`settings-navigation-section-${section.id}`}
      className="flex flex-col gap-1 md:gap-1"
    >
      <div className="font-heading text-foreground px-1 pt-1 text-xs font-extrabold tracking-tight uppercase md:px-2 md:pt-3 md:pb-1 md:text-sm">
        {section.label}
      </div>
      <div
        className={cn(
          'grid gap-2 pb-1 md:flex md:flex-col md:flex-wrap md:gap-1 md:overflow-visible md:pb-0',
          isAppSection ? 'grid-cols-5' : 'grid-cols-3',
        )}
      >
        {section.items.map((item) => (
          <SettingsPanelNavigationItem
            key={item.id}
            id={item.id}
            label={item.label}
            icon={item.icon}
            isActive={section.activeItemId === item.id}
            onClick={() => section.onSelect(item.id)}
            layout={isAppSection ? 'tile' : 'pill'}
          />
        ))}
      </div>
    </div>
  );
};
