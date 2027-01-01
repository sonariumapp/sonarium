import { XIcon } from 'lucide-react';
import { FC, ReactNode } from 'react';

import { Button } from '../Button';
import { DialogRoot } from '../Dialog/DialogRoot';
import { SettingsPanelContent } from './SettingsPanelContent';
import { SettingsPanelNavigation } from './SettingsPanelNavigation';

export type SettingsNavigationItem = {
  id: string;
  label: string;
  icon?: ReactNode;
};

export type SettingsNavigationSection = {
  id: string;
  label: string;
  items: SettingsNavigationItem[];
  activeItemId: string | null;
  onSelect: (itemId: string) => void;
};

type SettingsPanelProps = {
  isOpen: boolean;
  onClose: () => void;
  sections: SettingsNavigationSection[];
  navigationFooter?: ReactNode;
  children: ReactNode;
};

const headerLabel = (sections: SettingsNavigationSection[]): string =>
  sections.find((section) => section.id === 'general')?.label ??
  sections[0]?.label ??
  '';

export const SettingsPanel: FC<SettingsPanelProps> = ({
  isOpen,
  onClose,
  sections,
  navigationFooter,
  children,
}) => (
  <DialogRoot
    isOpen={isOpen}
    onClose={onClose}
    className="narrow:inset-0 narrow:rounded-none narrow:border-0 fixed inset-8 flex w-auto max-w-none flex-col p-0 md:flex-row [html[data-android='true']_&]:inset-0 [html[data-android='true']_&]:rounded-none [html[data-android='true']_&]:border-0"
    closeButtonClassName="max-md:hidden"
  >
    <div
      data-testid="settings-panel-header"
      className="border-border flex h-14 shrink-0 items-center justify-between border-b-(length:--border-width) px-4 md:hidden [html[data-android='true']_&]:h-auto [html[data-android='true']_&]:min-h-14 [html[data-android='true']_&]:pt-[var(--safe-area-inset-top,env(safe-area-inset-top))]"
    >
      <span className="font-heading text-foreground truncate text-base font-extrabold tracking-tight uppercase">
        {headerLabel(sections)}
      </span>
      <Button
        variant="text"
        size="icon-sm"
        onClick={onClose}
        aria-label="Close"
        data-testid="settings-panel-close"
      >
        <XIcon size={16} />
      </Button>
    </div>
    <SettingsPanelNavigation sections={sections} footer={navigationFooter} />
    <SettingsPanelContent>{children}</SettingsPanelContent>
  </DialogRoot>
);
