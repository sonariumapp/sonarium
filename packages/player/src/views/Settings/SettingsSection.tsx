import { FC } from 'react';

import type { SettingDefinition } from '@nuclearplayer/plugin-sdk';
import { SectionShell } from '@nuclearplayer/ui';

import { SettingFieldWithHost } from './SettingFieldWithHost';

type SettingsSectionProps = {
  title: string;
  settings: SettingDefinition[];
};

const settingKey = (definition: SettingDefinition): string => {
  if (definition.source?.type === 'plugin') {
    return `plugin.${definition.source.pluginId}.${definition.id}`;
  }
  return `core.${definition.id}`;
};

export const SettingsSection: FC<SettingsSectionProps> = ({
  title,
  settings,
}) => (
  <SectionShell title={title} className="mb-0">
    <div className="flex flex-col gap-4 md:gap-6">
      {settings.map((definition) => (
        <SettingFieldWithHost
          key={settingKey(definition)}
          definition={definition}
        />
      ))}
    </div>
  </SectionShell>
);
