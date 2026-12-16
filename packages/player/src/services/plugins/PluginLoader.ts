import { join } from '@tauri-apps/api/path';
import { readTextFile } from '@tauri-apps/plugin-fs';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';

import { NuclearPluginAPI } from '@nuclearplayer/plugin-sdk';
import type {
  LoadedPlugin,
  NuclearPlugin,
  PluginManifest,
  PluginMetadata,
} from '@nuclearplayer/plugin-sdk';
import * as nuclearUI from '@nuclearplayer/ui';

import { errorMessage } from '../../utils/errorMessage';
import { Logger } from '../logger';
import { compilePlugin } from './pluginCompiler';
import { safeParsePluginManifest } from './pluginManifest';
import { createPluginSandbox, type PluginSandbox } from './pluginSandbox';

const ALLOWED_MODULES: Record<string, unknown> = {
  '@nuclearplayer/plugin-sdk': { NuclearPluginAPI },
  '@nuclearplayer/ui': nuclearUI,
  react: React,
  'react/jsx-runtime': jsxRuntime,
};

const requireAllowedModule = (id: string) => {
  if (id in ALLOWED_MODULES) {
    return ALLOWED_MODULES[id];
  }
  Logger.plugins.error(`Plugin tried to require unknown module: ${id}`);
  throw new Error(`Module ${id} not found`);
};

/**
 * Evaluate a compiled plugin module. Passing a sandbox shadows the page
 * globals a plugin must not use; omitting it keeps the old page-context
 * behaviour for custom view sources (see docs/plugin-isolation.md).
 */
export const evaluateModule = (
  code: string,
  sandbox?: PluginSandbox,
): unknown => {
  const module: { exports: unknown } = { exports: {} };
  try {
    new Function(
      'exports',
      'module',
      'require',
      ...(sandbox?.names ?? []),
      code,
    )(module.exports, module, requireAllowedModule, ...(sandbox?.values ?? []));
  } catch (error) {
    // Phase 1 evaluates plugins in-realm, which needs CSP script-src
    // 'unsafe-eval'. Removing that directive before phase 2 moves logic
    // plugins to a worker host makes every plugin fail here at load time.
    if (error instanceof EvalError) {
      throw new Error(
        'Plugin evaluation requires CSP unsafe-eval until logic plugins run in a worker host',
        { cause: error },
      );
    }
    throw error;
  }
  return module.exports;
};

export class PluginLoader {
  private path: string;
  private manifest?: PluginManifest;
  private entryPath?: string;
  private pluginCode?: string;
  private warnings: string[] = [];

  constructor(path: string) {
    this.path = path;
  }

  private async readRawPackageJson(): Promise<unknown> {
    const packageJsonPath = await join(this.path, 'package.json');
    Logger.plugins.debug(`Reading package.json from ${packageJsonPath}`);
    const packageJsonContent = await readTextFile(packageJsonPath);
    return JSON.parse(packageJsonContent);
  }

  private async readManifest(): Promise<PluginManifest> {
    const raw = await this.readRawPackageJson();
    const res = safeParsePluginManifest(raw);
    if (!res.success) {
      const msg = res.errors.join('; ');
      Logger.plugins.error(`Invalid package.json at ${this.path}: ${msg}`);
      throw new Error(`Invalid package.json: ${msg}`);
    }
    this.warnings = res.warnings;
    this.manifest = res.data;
    Logger.plugins.debug(
      `Parsed manifest for ${this.manifest.name}@${this.manifest.version}`,
    );
    return this.manifest;
  }

  private buildMetadata(manifest: PluginManifest): PluginMetadata {
    return {
      id: manifest.name,
      name: manifest.name,
      displayName: manifest.nuclear?.displayName || manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
      category: manifest.nuclear?.category,
      categories: manifest.nuclear?.categories ?? [],
      icon: manifest.nuclear?.icon,
      permissions: manifest.nuclear?.permissions || [],
    };
  }

  private async resolveEntryPath(manifest: PluginManifest): Promise<string> {
    if (manifest.main) {
      const entryPath = await join(this.path, manifest.main);
      Logger.plugins.debug(`Entry path from manifest.main: ${entryPath}`);
      return entryPath;
    }
    const candidates = [
      'index.js',
      'index.ts',
      'index.tsx',
      'dist/index.js',
      'dist/index.ts',
      'dist/index.tsx',
    ];
    for (const candidate of candidates) {
      try {
        const full = await join(this.path, candidate);
        await readTextFile(full);
        Logger.plugins.debug(`Entry path resolved to ${full}`);
        return full;
      } catch {
        /* Do nothing */
      }
    }
    Logger.plugins.error(
      `Could not resolve entry file for plugin at ${this.path}`,
    );
    throw new Error(
      'Could not resolve plugin entry file (main, index.js, index.ts, index.tsx, dist/index.js, dist/index.ts, dist/index.tsx)',
    );
  }

  private async readPluginCode(entryPath: string): Promise<string> {
    Logger.plugins.debug(`Compiling plugin from ${entryPath}`);
    const compiled = await compilePlugin(entryPath);
    if (compiled != null) {
      Logger.plugins.debug(
        `Plugin compiled successfully (${compiled.length} chars)`,
      );
      this.pluginCode = compiled;
      return compiled;
    }
    Logger.plugins.debug(`Reading pre-compiled plugin code from ${entryPath}`);
    this.pluginCode = await readTextFile(entryPath);
    return this.pluginCode;
  }

  private evaluatePlugin(code: string, sandbox: PluginSandbox): NuclearPlugin {
    Logger.plugins.debug('Evaluating plugin code');
    let moduleExports: unknown;
    try {
      moduleExports = evaluateModule(code, sandbox);
    } catch (error) {
      Logger.plugins.error(`Plugin evaluation failed: ${errorMessage(error)}`);
      throw error;
    }

    // @ts-expect-error exports are actually unknown
    const plugin = moduleExports.default || moduleExports;

    if (!plugin || typeof plugin !== 'object') {
      Logger.plugins.error('Plugin does not export a default object');
      throw new Error('Plugin must export a default object.');
    }
    Logger.plugins.debug('Plugin code evaluated successfully');
    return plugin as NuclearPlugin;
  }

  async loadMetadata(): Promise<PluginMetadata> {
    const manifest = await this.readManifest();
    return this.buildMetadata(manifest);
  }

  async load(api?: NuclearPluginAPI): Promise<LoadedPlugin> {
    Logger.plugins.debug(`Loading plugin from ${this.path}`);
    const manifest = this.manifest ?? (await this.readManifest());
    const metadata = this.buildMetadata(manifest);
    this.entryPath = await this.resolveEntryPath(manifest);
    const code = await this.readPluginCode(this.entryPath);
    const instance = this.evaluatePlugin(
      code,
      createPluginSandbox(metadata.id),
    );
    if (instance.onLoad && api) {
      Logger.plugins.debug(`Calling onLoad for ${metadata.id}`);
      await instance.onLoad(api);
    }
    Logger.plugins.info(
      `Plugin ${metadata.id}@${metadata.version} loaded successfully`,
    );
    return {
      metadata,
      instance,
      path: this.path,
    };
  }

  getWarnings(): string[] {
    return this.warnings;
  }

  /**
   * True when package.json actually carried nuclear.permissions (including an
   * explicit empty list). A missing field stays on the legacy contract; an
   * explicit [] is enforced as default-deny.
   */
  hasDeclaredPermissions(): boolean {
    return this.manifest?.nuclear?.permissions !== undefined;
  }
}
