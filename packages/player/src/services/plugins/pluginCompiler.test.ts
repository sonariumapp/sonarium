import { describe, expect, it } from 'vitest';

import { PluginFsMock } from '../../test/mocks/plugin-fs';
import { compilePlugin } from './pluginCompiler';

describe('compilePlugin', () => {
  it('turns an ESM javascript plugin into commonjs', async () => {
    PluginFsMock.reset();
    PluginFsMock.setReadTextFileByMap({
      '/plugin/index.js': 'export default { onLoad() {} };\n',
    });

    const code = await compilePlugin('/plugin/index.js');

    expect(code).toBeDefined();
    expect(code).toContain('exports.default');
    expect(code).not.toContain('export default');
  });

  it('leaves other extensions alone', async () => {
    await expect(compilePlugin('/plugin/index.css')).resolves.toBeUndefined();
  });
});
