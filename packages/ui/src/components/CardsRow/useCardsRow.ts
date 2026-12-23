import isEmpty from 'lodash-es/isEmpty';
import { RefObject, useEffect, useMemo, useRef, useState } from 'react';

import { CardsRowItem } from './CardsRow';

const SCROLL_INCREMENT = 176;

const readReducedScrollMotion = (): boolean => {
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  ) {
    return true;
  }
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    return (
      root.dataset.performance === 'true' ||
      root.getAttribute('data-power-save') === 'true'
    );
  }
  return false;
};

type UseCardsRowResult = {
  filterText: string;
  setFilterText: (text: string) => void;
  clearFilter: () => void;
  filteredItems: CardsRowItem[];
  scrollContainerRef: RefObject<HTMLDivElement>;
  scrollLeft: () => void;
  scrollRight: () => void;
  reducedScrollMotion: boolean;
};

export function useCardsRow(items: CardsRowItem[]): UseCardsRowResult {
  const [filterText, setFilterText] = useState('');
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [reducedScrollMotion, setReducedScrollMotion] = useState(
    readReducedScrollMotion,
  );

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }

    const sync = () => setReducedScrollMotion(readReducedScrollMotion());
    sync();

    const root = document.documentElement;
    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-performance', 'data-power-save'],
    });

    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    media?.addEventListener?.('change', sync);

    return () => {
      observer.disconnect();
      media?.removeEventListener?.('change', sync);
    };
  }, []);

  const filteredItems = useMemo(() => {
    if (isEmpty(filterText.trim())) {
      return items;
    }
    const lowerFilter = filterText.toLowerCase();
    return items.filter((item) =>
      item.title.toLowerCase().includes(lowerFilter),
    );
  }, [items, filterText]);

  const scrollBehavior = (): ScrollBehavior =>
    readReducedScrollMotion() ? 'auto' : 'smooth';

  const scrollLeft = () => {
    scrollContainerRef.current?.scrollBy({
      left: -SCROLL_INCREMENT,
      behavior: scrollBehavior(),
    });
  };

  const scrollRight = () => {
    scrollContainerRef.current?.scrollBy({
      left: SCROLL_INCREMENT,
      behavior: scrollBehavior(),
    });
  };

  const clearFilter = () => {
    setFilterText('');
  };

  return {
    filterText,
    setFilterText,
    clearFilter,
    filteredItems,
    scrollContainerRef,
    scrollLeft,
    scrollRight,
    reducedScrollMotion,
  };
}
