import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (relative: string) =>
  readFileSync(new URL(relative, import.meta.url), 'utf8');

const scriptSrcOf = (csp: string): string =>
  csp
    .split(';')
    .map((directive) => directive.trim())
    .find((directive) => directive.startsWith('script-src')) ?? '';

describe('plugin CSP guard', () => {
  it('keeps unsafe-eval only while the in-realm evaluator needs new Function', () => {
    const config = JSON.parse(read('../../../src-tauri/tauri.conf.json')) as {
      app: { security: { csp: string } };
    };
    const scriptSrc = scriptSrcOf(config.app.security.csp);
    const loader = read('./PluginLoader.ts');
    const usesNewFunction = /new\s+Function\s*\(/.test(loader);

    // Phase 1 evaluates plugins in the webview realm with new Function. When
    // phase 2 moves logic plugins to a worker host, remove unsafe-eval with
    // the evaluator instead of leaving it in the CSP by habit.
    if (usesNewFunction) {
      expect(scriptSrc).toContain("'unsafe-eval'");
    } else {
      expect(scriptSrc).not.toContain("'unsafe-eval'");
    }

    // esbuild-wasm compiles plugins via WebAssembly; keep that permission
    // explicit so dropping unsafe-eval later still leaves compilation working.
    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
  });
});
