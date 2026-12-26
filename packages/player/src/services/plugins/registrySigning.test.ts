import { invoke } from '@tauri-apps/api/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { REGISTRY_PUBLIC_KEY, verifySignedRegistry } from './registrySigning';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

const record = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    algorithm: 'ed25519',
    keyId: 'test-key',
    publicKey: REGISTRY_PUBLIC_KEY,
    sha256: '0'.repeat(64),
    signature: '1'.repeat(128),
    ...overrides,
  });

const inApp = (value: boolean) => {
  const target = window as unknown as Record<string, unknown>;
  if (value) {
    target.__TAURI_INTERNALS__ = {};
  } else {
    delete target.__TAURI_INTERNALS__;
  }
};

describe('verifySignedRegistry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    inApp(false);
  });

  afterEach(() => {
    inApp(false);
  });

  it('accepts the pinned key outside the app runtime', async () => {
    await expect(
      verifySignedRegistry('{"version":1}', record()),
    ).resolves.toBeUndefined();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('verifies the bytes with the native command in the app runtime', async () => {
    inApp(true);
    invokeMock.mockResolvedValue(true);

    await verifySignedRegistry('{"version":1}', record());

    expect(invokeMock).toHaveBeenCalledWith('verify_registry_signature', {
      payload: '{"version":1}',
      signature: '1'.repeat(128),
      publicKey: REGISTRY_PUBLIC_KEY,
    });
  });

  it('rejects a bad native verification', async () => {
    inApp(true);
    invokeMock.mockResolvedValue(false);

    await expect(
      verifySignedRegistry('{"version":1}', record()),
    ).rejects.toThrow('did not verify');
  });

  it('fails closed when the native verifier returns no verdict', async () => {
    inApp(true);
    invokeMock.mockResolvedValue(undefined);

    await expect(
      verifySignedRegistry('{"version":1}', record()),
    ).rejects.toThrow('did not verify');
  });

  it('rejects an unknown signing key before touching the command', async () => {
    inApp(true);

    await expect(
      verifySignedRegistry(
        '{"version":1}',
        record({ publicKey: '11'.repeat(32) }),
      ),
    ).rejects.toThrow('unknown key');
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('rejects a malformed record', async () => {
    await expect(
      verifySignedRegistry('{"version":1}', '{"algorithm":"ed25519"}'),
    ).rejects.toThrow('malformed');
  });
});
