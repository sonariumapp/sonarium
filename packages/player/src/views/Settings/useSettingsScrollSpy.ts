import findLast from 'lodash-es/findLast';
import { useEffect, useMemo, useRef } from 'react';

import { useSettingsModalStore } from '../../stores/settingsModalStore';
import { useSettingsGroups } from './useSettingsGroups';

type SectionElements = Record<string, HTMLDivElement>;

export const highlightedSection = (
  sectionNames: string[],
  sections: SectionElements,
  viewport: Pick<HTMLDivElement, 'scrollTop' | 'clientHeight' | 'scrollHeight'>,
): string | undefined => {
  const registeredNames = sectionNames.filter((name) => sections[name]);
  if (registeredNames.length === 0) {
    return undefined;
  }
  const isScrolledToBottom =
    viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight;
  if (isScrolledToBottom) {
    return registeredNames[registeredNames.length - 1];
  }

  const viewportMiddle = viewport.scrollTop + viewport.clientHeight / 2;
  const lastSectionStartingAboveMiddle = findLast(registeredNames, (name) => {
    const offsetTop = sections[name]?.offsetTop;
    return typeof offsetTop === 'number' && offsetTop <= viewportMiddle;
  });
  return lastSectionStartingAboveMiddle ?? registeredNames[0];
};

// Scrolls to the selected section when clicked, and updates the selected section when scrolling
export const useSettingsScrollSpy = () => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const sectionsRef = useRef<SectionElements>({});
  const groups = useSettingsGroups();
  const activeItemId = useSettingsModalStore((state) => state.activeItemId);
  const selectItem = useSettingsModalStore((state) => state.selectItem);

  const sectionNames = useMemo(
    () => groups.map((group) => group.name),
    [groups],
  );

  const registerSection =
    (name: string) => (element: HTMLDivElement | null) => {
      if (element) {
        sectionsRef.current[name] = element;
      } else {
        delete sectionsRef.current[name];
      }
    };

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) {
      return;
    }
    const handleScroll = () => {
      const nextSection = highlightedSection(
        sectionNames,
        sectionsRef.current,
        viewport,
      );
      if (!nextSection) {
        return;
      }
      if (useSettingsModalStore.getState().activeItemId !== nextSection) {
        selectItem(nextSection);
      }
    };

    viewport.addEventListener('scroll', handleScroll);
    return () => viewport.removeEventListener('scroll', handleScroll);
  }, [sectionNames, selectItem]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (activeItemId === null || !viewport) {
      return;
    }
    const currentSection = highlightedSection(
      sectionNames,
      sectionsRef.current,
      viewport,
    );
    if (!currentSection || currentSection === activeItemId) {
      return;
    }
    const target = sectionsRef.current[activeItemId];
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView();
    }
  }, [sectionNames, activeItemId]);

  return { viewportRef, registerSection };
};
