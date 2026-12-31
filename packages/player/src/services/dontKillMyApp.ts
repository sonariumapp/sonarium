import { errorMessage } from '../utils/errorMessage';
import { httpHost } from './httpHost';
import { buildXiaomiFallbackGuideHtml } from './miuiSupport';
import { guardOutgoingRequest } from './privacyGuard';

// Vendor battery guides from dontkillmyapp.com (JSON API v2).
const DKMA_BASE = 'https://dontkillmyapp.com';
const DKMA_API = `${DKMA_BASE}/api/v2`;
const CACHE_KEY_PREFIX = 'sonarium.dkma.v2.';
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type DontKillMyAppGuide = {
  name: string;
  url: string;
  award: number | null;
  position: number | null;
  userSolution: string;
  offline?: boolean;
};

type CachedGuide = {
  expiresAt: number;
  guide: DontKillMyAppGuide;
};

const memoryCache = new Map<string, CachedGuide>();

export const clearDontKillMyAppMemoryCache = (): void => {
  memoryCache.clear();
};

const ALLOWED_TAGS = new Set([
  'P',
  'BR',
  'UL',
  'OL',
  'LI',
  'STRONG',
  'EM',
  'B',
  'I',
  'A',
  'H3',
  'H4',
  'CODE',
]);

export const vendorSlug = (manufacturer: string): string =>
  manufacturer
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const DROPPED_CONTENT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'IFRAME',
  'OBJECT',
  'EMBED',
]);

export const deviceManufacturer = (): string => {
  if (typeof window === 'undefined') {
    return 'unknown';
  }
  try {
    const raw = window.SonariumAndroid?.getManufacturer?.()?.trim();
    if (!raw) {
      return 'unknown';
    }
    const slug = vendorSlug(raw);
    const lower = raw.toLowerCase();
    if (
      !slug ||
      lower === 'unknown' ||
      slug === 'unknown' ||
      slug === 'unknown-vendor'
    ) {
      return 'unknown';
    }
    return raw;
  } catch {
    return 'unknown';
  }
};

const XIAOMI_FAMILY_SLUGS = new Set(['xiaomi', 'redmi', 'poco']);

export const dkmaSlug = (manufacturer: string): string => {
  const slug = vendorSlug(manufacturer);
  return XIAOMI_FAMILY_SLUGS.has(slug) ? 'xiaomi' : slug;
};

export const hasDontKillMyAppVendor = (manufacturer: string): boolean => {
  const slug = dkmaSlug(manufacturer);
  return Boolean(slug) && slug !== 'unknown';
};

/** Local steps for Xiaomi / Redmi / POCO when the guide cannot be fetched. */
export const localDontKillMyAppGuide = (
  manufacturer: string,
): DontKillMyAppGuide | null => {
  if (dkmaSlug(manufacturer) !== 'xiaomi') {
    return null;
  }
  return {
    name: 'Xiaomi',
    url: '/xiaomi',
    award: null,
    position: null,
    userSolution: sanitizeDkmaHtml(buildXiaomiFallbackGuideHtml()),
    offline: true,
  };
};

export const dkmaPageUrl = (guide?: DontKillMyAppGuide | null): string => {
  const raw = guide?.url?.trim() ?? '';
  const path =
    raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')
      ? raw
      : '';
  return `${DKMA_BASE}${path}?app=Sonarium`;
};

/** Keep only plain formatting tags; links are limited to http(s). */
export const sanitizeDkmaHtml = (html: string): string => {
  if (typeof document === 'undefined') {
    return '';
  }
  // Parse an inert document, and use that document's nodes so sanitizing does
  // not depend on the page DOM (or its global Node constants).
  const parsed = new DOMParser().parseFromString(
    `<div>${html}</div>`,
    'text/html',
  );
  const root = parsed.body.firstElementChild;
  if (!root) {
    return '';
  }
  const doc = parsed;

  const clean = (node: Node): Node[] => {
    const out: Node[] = [];
    node.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        out.push(doc.createTextNode(child.textContent ?? ''));
        return;
      }
      if (child.nodeType !== 1) {
        return;
      }
      const element = child as HTMLElement;
      if (DROPPED_CONTENT_TAGS.has(element.tagName)) {
        return;
      }
      const children = clean(element);
      if (!ALLOWED_TAGS.has(element.tagName)) {
        out.push(...children);
        return;
      }
      const replacement = doc.createElement(element.tagName.toLowerCase());
      if (element.tagName === 'A') {
        const href = (element.getAttribute('href') ?? '').trim();
        if (/^https?:\/\//i.test(href)) {
          try {
            const url = new URL(href);
            if (url.protocol === 'http:' || url.protocol === 'https:') {
              replacement.setAttribute('href', url.href);
              replacement.setAttribute('rel', 'noopener noreferrer');
            }
          } catch {
            // Ignore malformed links; keep the link text.
          }
        }
      }
      children.forEach((childNode) => replacement.appendChild(childNode));
      out.push(replacement);
    });
    return out;
  };

  const container = doc.createElement('div');
  clean(root).forEach((node) => container.appendChild(node));
  return container.innerHTML;
};

const readCache = (slug: string): DontKillMyAppGuide | null => {
  const cached = memoryCache.get(slug);
  if (cached) {
    if (cached.expiresAt > Date.now()) {
      return cached.guide;
    }
    memoryCache.delete(slug);
  }
  if (typeof localStorage === 'undefined') {
    return null;
  }
  const key = `${CACHE_KEY_PREFIX}${slug}`;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<CachedGuide> | null;
    const expiresAt =
      typeof parsed?.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
        ? parsed.expiresAt
        : 0;
    if (
      expiresAt > Date.now() &&
      parsed?.guide &&
      typeof parsed.guide.name === 'string' &&
      parsed.guide.name.trim()
    ) {
      // Sanitize again on read: localStorage can outlive a sanitizer update
      // or be edited. Never render cached HTML unverified.
      const safeGuide: DontKillMyAppGuide = {
        name: parsed.guide.name.trim(),
        url: typeof parsed.guide.url === 'string' ? parsed.guide.url : '',
        award:
          typeof parsed.guide.award === 'number' ? parsed.guide.award : null,
        position:
          typeof parsed.guide.position === 'number'
            ? parsed.guide.position
            : null,
        userSolution: sanitizeDkmaHtml(String(parsed.guide.userSolution ?? '')),
        ...(parsed.guide.offline === true ? { offline: true } : {}),
      };
      memoryCache.set(slug, { expiresAt, guide: safeGuide });
      return safeGuide;
    }
    localStorage.removeItem(key);
  } catch {
    // Corrupt cache entry; remove it and refetch below.
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage unavailable.
    }
  }
  return null;
};

const writeCache = (slug: string, guide: DontKillMyAppGuide): void => {
  const entry: CachedGuide = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    guide,
  };
  memoryCache.set(slug, entry);
  if (typeof localStorage === 'undefined') {
    return;
  }
  try {
    localStorage.setItem(`${CACHE_KEY_PREFIX}${slug}`, JSON.stringify(entry));
  } catch {
    // Storage full or unavailable; memory cache still works.
  }
};

export const loadDontKillMyAppGuide = async (
  manufacturer = deviceManufacturer(),
): Promise<DontKillMyAppGuide> => {
  const slug = dkmaSlug(manufacturer);
  if (!hasDontKillMyAppVendor(manufacturer) || !slug || slug === 'unknown') {
    throw new Error('Unknown device vendor');
  }
  const cached = readCache(slug);
  if (cached) {
    return cached;
  }

  const fallback = localDontKillMyAppGuide(manufacturer);
  const fallbackOrThrow = (error: unknown): DontKillMyAppGuide => {
    if (fallback) {
      writeCache(slug, fallback);
      return fallback;
    }
    throw error;
  };

  const endpoint = `${DKMA_API}/${encodeURIComponent(slug)}.json`;
  let response;
  try {
    // Goes through the same strict-offline gate and network log as the app's
    // other requests.
    guardOutgoingRequest(endpoint, { kind: 'app-api' });
    response = await httpHost.fetch(endpoint, { method: 'GET' });
  } catch (error) {
    return fallbackOrThrow(new Error(errorMessage(error), { cause: error }));
  }
  if (response.status < 200 || response.status >= 300) {
    return fallbackOrThrow(
      new Error(`dontkillmyapp.com has no guide for ${manufacturer}`),
    );
  }

  let data: {
    name?: string;
    url?: string;
    award?: number | null;
    position?: number | null;
    user_solution?: string;
  };
  try {
    data = JSON.parse(response.body) as typeof data;
  } catch {
    return fallbackOrThrow(
      new Error('dontkillmyapp.com returned an unreadable guide'),
    );
  }

  const guide: DontKillMyAppGuide = {
    name:
      typeof data.name === 'string' && data.name.trim()
        ? data.name.trim()
        : manufacturer,
    url: typeof data.url === 'string' ? data.url : '',
    award: typeof data.award === 'number' ? data.award : null,
    position: typeof data.position === 'number' ? data.position : null,
    userSolution: sanitizeDkmaHtml(
      (typeof data.user_solution === 'string' ? data.user_solution : '')
        .replace(/\[your app\]/gi, 'Sonarium')
        .replace(/\[app name\]/gi, 'Sonarium'),
    ),
  };
  writeCache(slug, guide);
  return guide;
};
