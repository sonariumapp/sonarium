import { LazyStore } from '@tauri-apps/plugin-store';
import type { z } from 'zod';

import { reportError } from '../utils/logging';
import type { LogScope } from './logger';

export const loadValidated = async <S extends z.ZodType>(
  store: LazyStore,
  key: string,
  schema: S,
  domain: LogScope,
  migrate?: (raw: unknown) => unknown,
): Promise<z.output<S> | null> => {
  let raw: unknown;
  try {
    raw = await store.get<unknown>(key);
  } catch (error) {
    console.warn(`Failed to read ${domain} data; using defaults`, error);
    return null;
  }
  if (raw == null) {
    return null;
  }
  let result = schema.safeParse(raw);
  if (!result.success && migrate) {
    const migrated = migrate(raw);
    if (migrated !== raw) {
      result = schema.safeParse(migrated);
    }
  }
  if (!result.success) {
    await reportError(domain, {
      userMessage: `${domain} data is corrupted`,
      error: result.error,
    });
    return null;
  }
  return result.data;
};
