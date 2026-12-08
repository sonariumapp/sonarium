import { describe, expect, it } from 'vitest';

import { assertNoDowngrade } from './pluginVersion';

describe('assertNoDowngrade', () => {
  it('allows the first install', () => {
    expect(() => assertNoDowngrade('p', undefined, '1.0.0')).not.toThrow();
  });

  it('allows the same version and upgrades', () => {
    expect(() => assertNoDowngrade('p', '1.0.0', '1.0.0')).not.toThrow();
    expect(() => assertNoDowngrade('p', '1.0.0', '1.2.0')).not.toThrow();
    expect(() => assertNoDowngrade('p', '1.0.0', '2.0.0')).not.toThrow();
  });

  it('refuses a downgrade', () => {
    expect(() => assertNoDowngrade('p', '2.0.0', '1.9.9')).toThrow(
      'refusing to downgrade p from 2.0.0 to 1.9.9',
    );
  });

  it('refuses a downgrade across prerelease tags', () => {
    expect(() => assertNoDowngrade('p', '1.0.0', '1.0.0-beta.1')).toThrow(
      'refusing to downgrade',
    );
  });
});
