import { act, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { i18n } from '@nuclearplayer/i18n';

import { STRICT_OFFLINE_SETTING_ID } from '../services/privacyGuard';
import { useSettingsStore } from '../stores/settingsStore';
import { OfflineBanner } from './OfflineBanner';

const setNavigatorOnline = (value: boolean | undefined) => {
  if (value === undefined) {
    Reflect.deleteProperty(navigator, 'onLine');
    return;
  }
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
};

const renderBanner = () =>
  render(
    <I18nextProvider i18n={i18n}>
      <OfflineBanner />
    </I18nextProvider>,
  );

describe('OfflineBanner', () => {
  beforeEach(() => {
    setNavigatorOnline(true);
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
  });

  afterEach(() => {
    setNavigatorOnline(undefined);
    useSettingsStore.setState({ definitions: {}, values: {}, loaded: true });
  });

  it('stays hidden while online', () => {
    renderBanner();
    expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument();
  });

  it('shows an offline notice and hides it when connectivity returns', () => {
    setNavigatorOnline(false);
    renderBanner();

    const banner = screen.getByTestId('offline-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveTextContent('Offline');
    expect(banner).toHaveTextContent('Downloads and local files still play.');

    setNavigatorOnline(true);
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument();
  });

  it('stays hidden when strict offline mode is enabled on purpose', () => {
    setNavigatorOnline(false);
    useSettingsStore.setState({
      values: { [STRICT_OFFLINE_SETTING_ID]: true },
    });
    renderBanner();

    expect(screen.queryByTestId('offline-banner')).not.toBeInTheDocument();
  });
});
