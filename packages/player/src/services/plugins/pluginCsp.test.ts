import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url), 'utf8');

const scriptSrcOf = (csp: string): string =>
  csp
    .split(';')
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith('script-src')) ?? '';

const directiveOf = (csp: string, name: string): string =>
  csp
    .split(';')
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith(`${name} `)) ?? '';

describe('plugin CSP guard', () => {
  it('never allows eval or new Function in the webview realm', () => {
    const config = JSON.parse(read('../../../src-tauri/tauri.conf.json')) as {
      app: { security: { csp: string } };
    };
    const csp = config.app.security.csp;
    const scriptSrc = scriptSrcOf(csp);
    const scriptTokens = scriptSrc.split(/\s+/);

    // Logic plugins execute in a worker imported as a blob module; view
    // plugin source is hydrated the same way. Neither needs eval in the page
    // or worker, and the worker also hardens its own global scope.
    expect(scriptTokens).not.toContain("'unsafe-eval'");
    expect(scriptTokens).toContain('blob:');
    expect(directiveOf(csp, 'worker-src').split(/\s+/)).toContain("'self'");

    const evaluatorSources = [
      './PluginLoader.ts',
      './pluginWorker.ts',
      './pluginWorkerRuntime.ts',
      './pluginWorkerModule.ts',
      '../../services/bridge/hydrateView.ts',
    ];
    for (const file of evaluatorSources) {
      const source = read(file);
      expect(source).not.toMatch(/\bnew\s+Function\s*\(/);
      expect(source).not.toMatch(/(^|[^.\w])eval\s*\(/);
    }
  });

  it('keeps wasm-unsafe-eval only because esbuild-wasm compiles plugins', () => {
    const config = JSON.parse(read('../../../src-tauri/tauri.conf.json')) as {
      app: { security: { csp: string } };
    };
    const scriptSrc = scriptSrcOf(config.app.security.csp);
    const compiler = read('./pluginCompiler.ts');

    expect(compiler).toContain('esbuild-wasm');
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
  });
});
