import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';

import * as pluginSdk from '@nuclearplayer/plugin-sdk';
import type {
  CustomViewComponent,
  CustomViewDefinition,
} from '@nuclearplayer/plugin-sdk';
import * as nuclearUI from '@nuclearplayer/ui';

import { getEsbuild } from '../plugins/pluginCompiler';
import { importModuleSource } from '../plugins/pluginWorkerModule';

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

const VIEW_MODULES: Record<string, unknown> = {
  '@nuclearplayer/plugin-sdk': pluginSdk,
  '@nuclearplayer/ui': nuclearUI,
  react: React,
  'react/jsx-runtime': jsxRuntime,
};

let nextModulesKey = 1;

/**
 * Raw view definitions still render in the app page until phase 3 moves view
 * plugins to a sandboxed iframe. They no longer need eval/new Function: the
 * transformed CommonJS source is imported as a short-lived blob module (the
 * CSP allows blob: modules and never unsafe-eval).
 */
export const hydrateView = async (
  rawView: RawViewDefinition,
): Promise<CustomViewDefinition> => {
  const esbuild = await getEsbuild();
  const { code } = await esbuild.transform(rawView.source, {
    loader: 'tsx',
    format: 'cjs',
    jsx: 'automatic',
  });

  const modulesKey = `__SONARIUM_VIEW_MODULES_${nextModulesKey++}__`;
  const globalRecord = globalThis as unknown as Record<string, unknown>;
  const source = `
const __modules = globalThis[${JSON.stringify(modulesKey)}];
const require = (id) => {
  if (!__modules || !Object.prototype.hasOwnProperty.call(__modules, id)) {
    throw new Error('Module ' + id + ' not found');
  }
  return __modules[id];
};
const module = { exports: {} };
const exports = module.exports;
${code}
;export default module.exports;
`;
  globalRecord[modulesKey] = VIEW_MODULES;
  try {
    const namespace = await importModuleSource(source);
    const resolveComponent = (
      exportName: string,
    ): CustomViewComponent | undefined => {
      const direct = namespace[exportName];
      if (typeof direct === 'function') {
        return direct as CustomViewComponent;
      }
      const exported = namespace.default;
      if (exported && typeof exported === 'object') {
        const entry = (exported as Record<string, unknown>)[exportName];
        if (typeof entry === 'function') {
          return entry as CustomViewComponent;
        }
      }
      return undefined;
    };
    return {
      id: rawView.id,
      title: rawView.title,
      icon: rawView.icon,
      routes: rawView.routes.map((route) => ({
        path: route.path,
        component: resolveComponent(route.export ?? 'default')!,
      })),
    };
  } finally {
    delete globalRecord[modulesKey];
  }
};
