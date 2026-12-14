import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

import { useSettingsModalStore } from '../../stores/settingsModalStore';
import { useSettingsStore } from '../../stores/settingsStore';
import {
  highlightedSection,
  useSettingsScrollSpy,
} from './useSettingsScrollSpy';

const viewport = (
  scrollTop: number,
  clientHeight = 400,
  scrollHeight = 1000,
) => ({ scrollTop, clientHeight, scrollHeight });

describe('highlightedSection', () => {
  const sections = {
    general: { offsetTop: 0 },
    playback: { offsetTop: 300 },
  } as unknown as Record<string, HTMLDivElement>;

  it('ignores section names that are not registered yet', () => {
    expect(
      highlightedSection(['general', 'missing'], sections, viewport(100)),
    ).toBe('general');
    expect(
      highlightedSection(['missing', 'general'], sections, viewport(999)),
    ).toBe('general');
  });

  it('returns undefined when no sections are registered', () => {
    expect(highlightedSection([], sections, viewport(100))).toBeUndefined();
    expect(
      highlightedSection(['missing'], sections, viewport(100)),
    ).toBeUndefined();
  });

  it('picks the last registered section above the viewport middle', () => {
    expect(
      highlightedSection(['general', 'playback'], sections, viewport(0)),
    ).toBe('general');
    expect(
      highlightedSection(['general', 'playback'], sections, viewport(100)),
    ).toBe('playback');
  });
});

const Harness = () => {
  const { viewportRef, registerSection } = useSettingsScrollSpy();
  return (
    <div ref={viewportRef} data-testid="viewport">
      <div ref={registerSection('general')} data-testid="general" />
      <div ref={registerSection('playback')} data-testid="playback" />
    </div>
  );
};

describe('useSettingsScrollSpy', () => {
  beforeEach(() => {
    useSettingsStore.setState({
      definitions: {
        'core.general.x': {
          id: 'general.x',
          title: 'X',
          category: 'general',
          kind: 'boolean',
          default: false,
        },
        'core.playback.y': {
          id: 'playback.y',
          title: 'Y',
          category: 'playback',
          kind: 'boolean',
          default: false,
        },
      },
      values: {},
      loaded: true,
    });
    useSettingsModalStore.setState({ activeItemId: null });
  });

  it('does not crash when the active item is an app tab or unknown section', () => {
    useSettingsModalStore.setState({ activeItemId: 'app-plugins' });
    expect(() => render(<Harness />)).not.toThrow();
    useSettingsModalStore.setState({ activeItemId: 'missing' });
    expect(() => render(<Harness />)).not.toThrow();
  });
});
