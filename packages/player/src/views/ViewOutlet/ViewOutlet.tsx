import { useParams } from '@tanstack/react-router';
import { FC, useMemo } from 'react';

import {
  customViewKey,
  useCustomViewsStore,
} from '../../stores/customViewsStore';
import { RuntimeTailwind } from './RuntimeTailwind';
import { SandboxedViewFrame } from './SandboxedViewFrame';
import { ViewRouteTable } from './ViewRouteTable';

export const ViewOutlet: FC = () => {
  const { pluginId, viewId, _splat } = useParams({
    from: '/plugin/$pluginId/$viewId/$',
  });
  const registered = useCustomViewsStore(
    (state) => state.views[customViewKey(pluginId, viewId)],
  );
  const routeTable = useMemo(
    () => new ViewRouteTable(registered?.view.routes ?? []),
    [registered],
  );

  if (!registered) {
    return null;
  }

  const path = _splat ?? '';
  const match = routeTable.match(path);
  if (!match) {
    throw new Error(`The view has no route for "${path}"`);
  }

  if (registered.view.sandbox) {
    const exportName = match.route.export ?? 'default';
    return (
      <SandboxedViewFrame
        key={`${customViewKey(pluginId, viewId)}:${path}:${exportName}`}
        pluginId={pluginId}
        pluginName={registered.pluginName}
        view={registered.view}
        exportName={exportName}
        params={match.params}
        api={registered.api}
      />
    );
  }

  const Page = match.route.component;
  if (!Page) {
    throw new Error(`The view route "${match.route.path}" has no component`);
  }
  return (
    <>
      <RuntimeTailwind />
      <Page params={match.params} api={registered.api} />
    </>
  );
};
