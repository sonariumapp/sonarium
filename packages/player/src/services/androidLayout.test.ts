import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  computeAndroidLayoutState,
  initAndroidLayout,
  parseAndroidLayoutMetrics,
  type AndroidLayoutMetrics,
} from './androidLayout';

const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

describe('androidLayout', () => {
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', {
      value: originalInnerWidth,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: originalInnerHeight,
      configurable: true,
    });
    delete document.documentElement.dataset.deviceClass;
    delete document.documentElement.dataset.orientation;
    delete document.documentElement.dataset.navMode;
    document.documentElement.style.cssText = '';
    delete window.__SONARIUM_LAYOUT_METRICS__;
    delete (window as unknown as { SonariumAndroid?: unknown }).SonariumAndroid;
    vi.restoreAllMocks();
  });

  it('parses bridge metrics and ignores malformed payloads', () => {
    expect(parseAndroidLayoutMetrics('not json')).toBeNull();
    expect(parseAndroidLayoutMetrics('{}')).toEqual(
      expect.objectContaining({ top: undefined, navMode: undefined }),
    );

    const parsed = parseAndroidLayoutMetrics(
      JSON.stringify({
        top: 40,
        bottom: 48,
        left: -10,
        navBottom: 48,
        navMode: 'three-button',
        orientation: 'portrait',
        fontScale: 1,
      }),
    );
    expect(parsed).toMatchObject({
      top: 40,
      bottom: 48,
      left: 0,
      navBottom: 48,
      navMode: 'three-button',
      orientation: 'portrait',
      fontScale: 1,
    });
  });

  it('keeps the 390dp phone baseline at 16px and caps tablets at 1.18x', () => {
    const phone = computeAndroidLayoutState({ width: 392, height: 872 });
    expect(phone.scale).toBeCloseTo(392 / 390, 4);
    expect(phone.fontSizePx).toBeCloseTo(16.08, 2);
    expect(phone.deviceClass).toBe('phone');
    expect(phone.orientation).toBe('portrait');

    const tablet = computeAndroidLayoutState({ width: 800, height: 1280 });
    expect(tablet.deviceClass).toBe('tablet');
    expect(tablet.scale).toBeCloseTo(1.18, 4);

    const small = computeAndroidLayoutState({ width: 320, height: 640 });
    expect(small.deviceClass).toBe('small-phone');
    expect(small.scale).toBe(1);
  });

  it('never compounds a large system font scale past the 1.3x cap', () => {
    const state = computeAndroidLayoutState({
      width: 392,
      height: 872,
      fontScale: 1.3,
    });
    expect(state.fontScale).toBe(1.3);
    expect(state.scale).toBe(1);
    expect(state.fontSizePx).toBe(16);
  });

  it('recomputes orientation without inflating landscape phones', () => {
    const portrait = computeAndroidLayoutState({ width: 392, height: 872 });
    const landscape = computeAndroidLayoutState({ width: 872, height: 392 });
    expect(landscape.orientation).toBe('landscape');
    expect(landscape.deviceClass).toBe('phone');
    expect(landscape.scale).toBeCloseTo(portrait.scale, 4);
  });

  it('uses real native insets when gesture or 3-button nav differs from env()', () => {
    const threeButton = computeAndroidLayoutState({
      width: 392,
      height: 872,
      env: { top: 40, right: 0, bottom: 0, left: 0 },
      native: {
        top: 40,
        bottom: 48,
        navBottom: 48,
        navMode: 'three-button',
      },
    });
    expect(threeButton.safeArea.bottom).toBe(48);
    expect(threeButton.navBottom).toBe(48);
    expect(threeButton.navMode).toBe('three-button');

    const gesture = computeAndroidLayoutState({
      width: 392,
      height: 872,
      env: { top: 40, right: 0, bottom: 24, left: 0 },
      native: { top: 40, bottom: 24, navBottom: 24, navMode: 'gesture' },
    });
    expect(gesture.safeArea.bottom).toBe(24);
    expect(gesture.navMode).toBe('gesture');

    const noBridge = computeAndroidLayoutState({
      width: 392,
      height: 872,
      env: { top: 40, right: 0, bottom: 24, left: 0 },
    });
    expect(noBridge.safeArea).toEqual({
      top: 40,
      right: 0,
      bottom: 24,
      left: 0,
    });
    expect(noBridge.navMode).toBe('unknown');
  });

  it('tracks visual viewport keyboard height and offset for dialogs', () => {
    const state = computeAndroidLayoutState({
      width: 392,
      height: 872,
      visualViewportHeight: 542,
      visualViewportTop: 301.45,
    });
    expect(state.keyboardOpen).toBe(true);
    expect(state.visualViewportHeight).toBe(542);
    expect(state.visualViewportTop).toBeCloseTo(301.45, 2);

    const closed = computeAndroidLayoutState({ width: 392, height: 872 });
    expect(closed.keyboardOpen).toBe(false);
    expect(closed.visualViewportHeight).toBe(872);
    expect(closed.visualViewportTop).toBe(0);
  });

  it('applies metrics and responds to bridge and viewport updates', () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 17) AppleWebKit/537.36',
      configurable: true,
    });
    Object.defineProperty(window, 'innerWidth', {
      value: 392,
      configurable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      value: 872,
      configurable: true,
    });
    const metrics: AndroidLayoutMetrics = {
      top: 40,
      bottom: 48,
      navBottom: 48,
      navMode: 'three-button',
      orientation: 'portrait',
      fontScale: 1,
    };
    (window as unknown as { SonariumAndroid?: unknown }).SonariumAndroid = {
      getLayoutMetrics: () => JSON.stringify(metrics),
      resetWebViewZoom: vi.fn(),
    };

    const stop = initAndroidLayout();
    const root = document.documentElement;
    expect(root.style.fontSize).toBe('16.08px');
    expect(root.style.getPropertyValue('--safe-area-inset-top')).toBe('40px');
    expect(root.style.getPropertyValue('--safe-area-inset-bottom')).toBe(
      '48px',
    );
    expect(root.style.getPropertyValue('--system-nav-inset-bottom')).toBe(
      '48px',
    );
    expect(root.style.getPropertyValue('--app-viewport-height')).toBe('872px');
    expect(root.style.getPropertyValue('--app-viewport-top')).toBe('0px');
    expect(root.dataset.keyboard).toBe('false');
    expect(root.dataset.navMode).toBe('three-button');

    metrics.bottom = 24;
    metrics.navBottom = 24;
    metrics.navMode = 'gesture';
    window.__SONARIUM_LAYOUT_METRICS__?.({
      top: 40,
      bottom: 24,
      navBottom: 24,
      navMode: 'gesture',
    });
    expect(root.style.getPropertyValue('--safe-area-inset-bottom')).toBe(
      '24px',
    );
    expect(root.dataset.navMode).toBe('gesture');

    stop();
    expect(window.__SONARIUM_LAYOUT_METRICS__).toBeUndefined();
  });
});
