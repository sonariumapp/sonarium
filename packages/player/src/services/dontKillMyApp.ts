import { errorMessage } from '../utils/errorMessage';
import { httpHost } from './httpHost';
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
};

type CachedGuide = {
  expiresAt: number;
  guide: DontKillMyAppGuide;
};

const memoryCache = new Map<string, CachedGuide>();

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

export const deviceManufacturer = (): string => {
  if (typeof window === 'undefined') {
    return 'unknown';
  }
  const raw = window.SonariumAndroid?.getManufacturer?.()?.trim();
  return raw || 'unknown';
};

export const dkmaPageUrl = (guide?: DontKillMyAppGuide | null): string => {
  const path = guide?.url?.startsWith('/') ? guide.url : '';
  return `${DKMA_BASE}${path}?app=Sonarium`;
};

/** Keep only plain formatting tags; links are limited to http(s). */
export const sanitizeDkmaHtml = (html: string): string => {
  if (typeof document === 'undefined') {
    return '';
  }
  const parsed = new DOMParser().parseFromString(
    `<div>${html}</div>`,
    'text/html',
  );
  const root = parsed.body.firstElementChild;
  if (!root) {
    return '';
  }

  const clean = (node: Node): Node[] => {
    const out: Node[] = [];
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        out.push(document.createTextNode(child.textContent ?? ''));
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) {
        return;
      }
      const element = child as HTMLElement;
      const children = clean(element);
      if (!ALLOWED_TAGS.has(element.tagName)) {
        out.push(...children);
        return;
      }
      const replacement = document.createElement(element.tagName.toLowerCase());
      if (element.tagName === 'A') {
        const href = element.getAttribute('href') ?? '';
        if (/^https?:\/\//i.test(href)) {
          replacement.setAttribute('href', href);
        }
      }
      children.forEach((childNode) => replacement.appendChild(childNode));
      out.push(replacement);
    });
    return out;
  };

  const container = document.createElement('div');
  clean(root).forEach((node) => container.appendChild(node));
  return container.innerHTML;
};

const readCache = (slug: string): DontKillMyAppGuide | null => {
  const cached = memoryCache.get(slug);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.guide;
  }
  if (typeof localStorage === 'undefined') {
    return null;
  }
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}${slug}`);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as CachedGuide;
    if (parsed.expiresAt > Date.now() && parsed.guide?.name) {
      // Sanitize again on read: localStorage can outlive a sanitizer update
      // or be edited. Never render cached HTML unverified.
      const safeGuide: DontKillMyAppGuide = {
        name: String(parsed.guide.name),
        url: typeof parsed.guide.url === 'string' ? parsed.guide.url : '',
        award:
          typeof parsed.guide.award === 'number' ? parsed.guide.award : null,
        position:
          typeof parsed.guide.position === 'number'
            ? parsed.guide.position
            : null,
        userSolution: sanitizeDkmaHtml(String(parsed.guide.userSolution ?? '')),
      };
      memoryCache.set(slug, { ...parsed, guide: safeGuide });
      return safeGuide;
    }
  } catch {
    // Corrupt cache entry; refetch below.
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
  const slug = vendorSlug(manufacturer);
  if (!slug || slug === 'unknown') {
    throw new Error('Unknown device vendor');
  }
  const cached = readCache(slug);
  if (cached) {
    return cached;
  }

  const endpoint = `${DKMA_API}/${encodeURIComponent(slug)}.json`;
  // Goes through the same strict-offline gate and network log as the app's
  // other requests.
  guardOutgoingRequest(endpoint, { kind: 'app-api' });
  let response;
  try {
    response = await httpHost.fetch(endpoint, { method: 'GET' });
  } catch (error) {
    throw new Error(errorMessage(error), { cause: error });
  }
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`dontkillmyapp.com has no guide for ${manufacturer}`);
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
    throw new Error('dontkillmyapp.com returned an unreadable guide');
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
