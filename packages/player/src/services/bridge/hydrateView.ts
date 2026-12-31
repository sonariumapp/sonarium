import type { CustomViewDefinition } from '@nuclearplayer/plugin-sdk';

import { getEsbuild } from '../plugins/pluginCompiler';

export type RawViewRoute = {
  path: string;
  export?: string;
};

export type RawViewDefinition = {
  id: string;
  title: string;
  icon: string;
  source: string;
  routes: RawViewRoute[];
};

const MAX_VIEW_SOURCE_LENGTH = 262_144;

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const validateRawViewDefinition = (rawView: RawViewDefinition): void => {
  if (!rawView || typeof rawView !== 'object') {
    throw new Error('View definition must be an object');
  }
  if (
    !isNonEmptyString(rawView.id) ||
    !isNonEmptyString(rawView.title) ||
    !isNonEmptyString(rawView.icon) ||
    !isNonEmptyString(rawView.source) ||
    !Array.isArray(rawView.routes)
  ) {
    throw new Error('View definition needs id, title, icon, source and routes');
  }
  if (rawView.source.length > MAX_VIEW_SOURCE_LENGTH) {
    throw new Error('View source exceeds maximum size');
  }
  for (const route of rawView.routes) {
    if (
      !route ||
      typeof route !== 'object' ||
      !isNonEmptyString(route.path) ||
      !route.path.startsWith('/') ||
      (route.export !== undefined && !isNonEmptyString(route.export))
    ) {
      throw new Error('View route needs a path starting with /');
    }
  }
};

/**
 * Raw view source is compiled to CommonJS on the host and executed only inside
 * the sandboxed iframe renderer. No plugin source is imported or evaluated in
 * the app page realm.
 */
export const hydrateView = async (
  rawView: RawViewDefinition,
): Promise<CustomViewDefinition> => {
  validateRawViewDefinition(rawView);
  const esbuild = await getEsbuild();
  const { code } = await esbuild.transform(rawView.source, {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
    supported: { 'dynamic-import': false },
  });
  return {
    id: rawView.id,
    title: rawView.title,
    icon: rawView.icon,
    routes: rawView.routes.map((route) => ({
      path: route.path,
      export: route.export,
    })),
    sandbox: { code },
  };
};
