import { useSyncExternalStore } from 'react';

export const PRIVACY_LOG_MAX_ENTRIES = 200;

export type PrivacyRequestKind = 'plugin-http' | 'app-api' | 'webview';

export type PrivacyLogEntry = {
  atIso: string;
  host: string;
  path: string;
  pluginId?: string;
  kind: PrivacyRequestKind;
  blocked?: boolean;
};

export type RequestLocation = {
  host: string;
  hostname: string;
  path: string;
  protocol: string;
  isNetwork: boolean;
};

export type PrivacyHostSummary = {
  host: string;
  count: number;
  blocked: number;
};

type Listener = () => void;

const listeners = new Set<Listener>();
let entries: PrivacyLogEntry[] = [];
let snapshot: readonly PrivacyLogEntry[] = entries;

const emit = (): void => {
  snapshot = entries.slice();
  listeners.forEach((listener) => listener());
};

/**
 * Parse a request URL into the pieces we are allowed to keep.
 *
 * Query strings and fragments are dropped entirely: they are the usual place
 * for tokens, signatures and cache-busting values, and none of that belongs in
 * a log. The parsed pathname is kept so the dashboard can show where a request
 * was headed without exposing its parameters.
 */
const NETWORK_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:']);

export const describeRequestUrl = (input: string): RequestLocation => {
  const trimmed = input.trim();
  try {
    // Protocol-relative URLs (//host/path) are valid WebView subresource
    // references and resolve against the page's network origin. Parse them as
    // https so strict offline treats them as network destinations instead of
    // letting them fall through the malformed-URL branch as local paths.
    const url = new URL(
      trimmed.startsWith('//') ? `https:${trimmed}` : trimmed,
    );
    return {
      host: url.host || 'local',
      hostname: url.hostname,
      path: url.pathname || '/',
      protocol: url.protocol,
      isNetwork: NETWORK_PROTOCOLS.has(url.protocol),
    };
  } catch {
    const path = trimmed.split(/[?#]/)[0] ?? '';
    return {
      host: 'local',
      hostname: '',
      path: path || '/',
      protocol: '',
      isNetwork: false,
    };
  }
};

export const recordPrivacyEntry = (
  entry: Omit<PrivacyLogEntry, 'atIso'> & { atIso?: string },
): void => {
  entries = [
    ...entries,
    {
      ...entry,
      atIso: entry.atIso ?? new Date().toISOString(),
    },
  ];

  if (entries.length > PRIVACY_LOG_MAX_ENTRIES) {
    entries = entries.slice(entries.length - PRIVACY_LOG_MAX_ENTRIES);
  }

  emit();
};

export const getPrivacyLog = (): readonly PrivacyLogEntry[] => snapshot;

export const subscribePrivacyLog = (listener: Listener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const clearPrivacyLog = (): void => {
  entries = [];
  emit();
};

export const summarizePrivacyLog = (
  log: readonly PrivacyLogEntry[] = snapshot,
): PrivacyHostSummary[] => {
  const byHost = new Map<string, PrivacyHostSummary>();

  for (const entry of log) {
    const summary = byHost.get(entry.host) ?? {
      host: entry.host,
      count: 0,
      blocked: 0,
    };
    summary.count += 1;
    if (entry.blocked) {
      summary.blocked += 1;
    }
    byHost.set(entry.host, summary);
  }

  return [...byHost.values()].sort(
    (a, b) => b.count - a.count || a.host.localeCompare(b.host),
  );
};

export const usePrivacyLog = (): readonly PrivacyLogEntry[] =>
  useSyncExternalStore(subscribePrivacyLog, getPrivacyLog, getPrivacyLog);
