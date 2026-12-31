import { screen, waitFor } from '@testing-library/react';

import { dispatch } from '../services/bridge/bridgeDispatcher';
import { RAW_STATS_VIEW, RAW_TOOLBOX_VIEW } from '../test/fixtures/customViews';
import { CustomViewsWrapper } from './CustomViews.test-wrapper';

const iframeSource = async () => {
  const iframe = await screen.findByTestId('sandboxed-view-iframe');
  return {
    iframe,
    srcDoc: iframe.getAttribute('srcdoc') ?? '',
  };
};

describe('Custom views from agents', () => {
  beforeEach(() => {
    CustomViewsWrapper.reset();
  });

  it('registers a raw view as a sandboxed iframe and opens it from the sidebar', async () => {
    await dispatch('Views.register', { view: RAW_STATS_VIEW });
    await CustomViewsWrapper.mount('/dashboard');

    expect(
      CustomViewsWrapper.sidebar.entry('Stats 2026').element,
    ).toBeVisible();
    await CustomViewsWrapper.sidebar.entry('Stats 2026').click();

    const { iframe, srcDoc } = await iframeSource();
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(iframe.getAttribute('srcDoc') ?? srcDoc).toContain(
      "default-src 'none'",
    );
    expect(srcDoc).toContain('stats-overview');
    expect(srcDoc).toContain('stats-overview-month-3');
  });

  it('selects the named route export and passes route params into the sandbox', async () => {
    await dispatch('Views.register', { view: RAW_STATS_VIEW });
    await CustomViewsWrapper.mount('/plugin/bridge/stats-2026/month/3');

    await waitFor(async () => {
      const { srcDoc } = await iframeSource();
      expect(srcDoc).toContain('"exportName":"Month"');
      expect(srcDoc).toContain('"month":"3"');
      expect(srcDoc).toContain('stats-month');
    });
  });

  it('includes the @nuclearplayer/ui shim for raw views importing Button', async () => {
    await dispatch('Views.register', { view: RAW_TOOLBOX_VIEW });
    await CustomViewsWrapper.mount('/plugin/bridge/toolbox');

    await waitFor(async () => {
      const { srcDoc } = await iframeSource();
      expect(srcDoc).toContain('toolbox-refresh');
      expect(srcDoc).toContain('@nuclearplayer/ui');
    });
  });
});
