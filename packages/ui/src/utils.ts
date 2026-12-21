import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge, validators } from 'tailwind-merge';

const twMerge = extendTailwindMerge<'surface'>({
  extend: {
    classGroups: {
      surface: [{ surface: [validators.isAny] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Detect whether the given element (or the document) renders right-to-left.
 * Checks the nearest explicit `dir` attribute first so tests and nested RTL
 * subtrees work without mutating <html>.
 */
export const isRtl = (element?: Element | null): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  const scope = element ?? document.documentElement;
  const dir =
    scope.closest('[dir]')?.getAttribute('dir') ??
    document.documentElement.getAttribute('dir') ??
    '';
  return dir.toLowerCase() === 'rtl';
};

export {
  applyArtworkUrlFilter,
  setArtworkUrlFilter,
  type ArtworkUrlFilter,
} from './utils/artworkFilter';
