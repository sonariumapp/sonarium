import { Component, ReactNode, type FC } from 'react';

import type {
  CustomSettingDefinition,
  SettingValue,
} from '@nuclearplayer/plugin-sdk';

import { Logger } from '../../services/logger';
import { widgetRegistry } from '../../services/widgetRegistry';
import { usePluginStore } from '../../stores/pluginStore';

type CustomWidgetFieldProps = {
  definition: CustomSettingDefinition;
  value: SettingValue | undefined;
  setValue: (v: SettingValue) => void;
};

const WidgetUnavailable: FC<{ detail?: string }> = ({ detail }) => (
  <div
    role="alert"
    data-testid="custom-widget-unavailable"
    className="border-border surface-input text-foreground/70 rounded-md border-(length:--border-width) px-3 py-2 text-sm"
  >
    This plugin setting is unavailable. Re-enable the plugin or reopen settings.
    {detail ? (
      <span className="mt-1 block font-mono text-xs opacity-60">{detail}</span>
    ) : null}
  </div>
);

class CustomWidgetErrorBoundary extends Component<
  { children: ReactNode; onError: (error: unknown) => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    this.props.onError(error);
  }

  render() {
    if (this.state.failed) {
      return <WidgetUnavailable detail="The plugin widget crashed." />;
    }
    return this.props.children;
  }
}

export const CustomWidgetField: FC<CustomWidgetFieldProps> = ({
  definition,
  value,
  setValue,
}) => {
  const source = definition.source as { pluginId?: unknown } | undefined;
  const pluginId =
    typeof source?.pluginId === 'string' && source.pluginId
      ? source.pluginId
      : 'unknown';
  const Widget =
    pluginId === 'unknown'
      ? undefined
      : widgetRegistry.get(pluginId, definition.widgetId);
  const pluginApi = usePluginStore((state) =>
    pluginId === 'unknown' ? undefined : state.plugins[pluginId]?.api,
  );

  if (!Widget) {
    return (
      <WidgetUnavailable
        detail={`Custom widget "${definition.widgetId}" not found for plugin "${pluginId}"`}
      />
    );
  }

  return (
    <CustomWidgetErrorBoundary
      key={`${pluginId}:${definition.widgetId}`}
      onError={(error) => {
        Logger.plugins.warn(
          `Custom widget "${definition.widgetId}" for plugin "${pluginId}" crashed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }}
    >
      <Widget
        value={value}
        setValue={setValue}
        definition={definition}
        api={pluginApi}
      />
    </CustomWidgetErrorBoundary>
  );
};
