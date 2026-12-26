import type {
  CustomWidgetComponent,
  WidgetRegistry,
} from '@nuclearplayer/plugin-sdk';

const toKey = (pluginId: string, widgetId: string) =>
  `plugin.${pluginId}.${widgetId}`;

export type PlayerWidgetRegistry = WidgetRegistry & {
  unregisterPlugin(pluginId: string): void;
};

export const createWidgetRegistry = (): PlayerWidgetRegistry => {
  const widgets = new Map<string, CustomWidgetComponent>();
  const widgetIdsByPlugin = new Map<string, Set<string>>();

  return {
    register(
      pluginId: string,
      widgetId: string,
      component: CustomWidgetComponent,
    ) {
      widgets.set(toKey(pluginId, widgetId), component);
      const widgetIds = widgetIdsByPlugin.get(pluginId) ?? new Set<string>();
      widgetIds.add(widgetId);
      widgetIdsByPlugin.set(pluginId, widgetIds);
    },

    unregister(pluginId: string, widgetId: string) {
      widgets.delete(toKey(pluginId, widgetId));
      const widgetIds = widgetIdsByPlugin.get(pluginId);
      if (widgetIds) {
        widgetIds.delete(widgetId);
        if (widgetIds.size === 0) {
          widgetIdsByPlugin.delete(pluginId);
        }
      }
    },

    unregisterPlugin(pluginId: string) {
      const widgetIds = widgetIdsByPlugin.get(pluginId);
      if (!widgetIds) {
        return;
      }
      for (const widgetId of widgetIds) {
        widgets.delete(toKey(pluginId, widgetId));
      }
      widgetIdsByPlugin.delete(pluginId);
    },

    get(pluginId: string, widgetId: string): CustomWidgetComponent | undefined {
      return widgets.get(toKey(pluginId, widgetId));
    },
  };
};

export const widgetRegistry = createWidgetRegistry();
