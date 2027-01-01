import {
  TEST_CHANGELOG,
  TEST_SONARIUM_CHANGELOG,
} from '../../test/fixtures/changelog';
import { WhatsNewWrapper } from './WhatsNew.test-wrapper';

vi.mock('../../../changelog.json', () => ({
  default: TEST_CHANGELOG,
}));

vi.mock('../../../sonarium-changelog.json', () => ({
  default: TEST_SONARIUM_CHANGELOG,
}));

vi.mock('@tauri-apps/api/core', async () => {
  const { defaultInvokeResult } =
    await import('../../test/utils/defaultInvokeResult');
  return {
    invoke: vi.fn((cmd: string) => defaultInvokeResult(cmd)),
  };
});

vi.mock('@tauri-apps/api/app', () => ({
  getVersion: vi.fn().mockResolvedValue('1.0.0'),
}));

vi.mock('@tauri-apps/plugin-log', () => ({
  attachLogger: vi.fn().mockResolvedValue(() => {}),
  warn: () => Promise.resolve(),
  debug: () => Promise.resolve(),
  trace: () => Promise.resolve(),
  info: () => Promise.resolve(),
  error: () => Promise.resolve(),
}));

describe("What's New view", () => {
  it('renders the view title', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.title).toHaveTextContent("What's New");
  });

  it('displays changelog entries with descriptions', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.entry(0).description).toHaveTextContent(
      'Sonarium playback engine moved to media3',
    );
    expect(WhatsNewWrapper.entry(1).description).toHaveTextContent(
      'Fixed offline downloads losing artwork',
    );
  });

  it('formats dates as human-readable strings', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.entry(0).date).toHaveTextContent('Mar 3, 2026');
    expect(WhatsNewWrapper.entry(2).date).toHaveTextContent('Mar 1, 2026');
  });

  it('shows type badges on each entry', async () => {
    await WhatsNewWrapper.mount();
    await WhatsNewWrapper.seeMoreButton.click();
    expect(WhatsNewWrapper.entry(0).typeBadge).toHaveTextContent('Feature');
    expect(WhatsNewWrapper.entry(1).typeBadge).toHaveTextContent('Fix');
    expect(WhatsNewWrapper.entry(4).typeBadge).toHaveTextContent('Improvement');
  });

  it('attributes sonarium entries to sonarium', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.entry(0).authorBadge).toHaveTextContent(
      'by sonarium',
    );
    expect(WhatsNewWrapper.entry(1).authorBadge).toHaveTextContent(
      'by sonarium',
    );
  });

  it('attributes upstream entries to upstream', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.entry(2).authorBadge).toHaveTextContent(
      'by upstream',
    );
  });

  it('filters entries by author', async () => {
    await WhatsNewWrapper.mount();

    await WhatsNewWrapper.filterButton('sonarium').click();
    expect(WhatsNewWrapper.entries).toHaveLength(2);
    expect(WhatsNewWrapper.entry(0).authorBadge).toHaveTextContent(
      'by sonarium',
    );

    await WhatsNewWrapper.filterButton('nukeop').click();
    expect(WhatsNewWrapper.entries).toHaveLength(3);
    expect(WhatsNewWrapper.entry(0).authorBadge).toHaveTextContent(
      'by upstream',
    );
  });

  it('shows a single contributor with @ prefix', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.entry(2).contributors).toHaveLength(1);
    expect(WhatsNewWrapper.entry(2).contributors[0]).toHaveTextContent(
      '@nukeop',
    );
  });

  it('shows multiple contributors', async () => {
    await WhatsNewWrapper.mount();
    await WhatsNewWrapper.seeMoreButton.click();
    expect(WhatsNewWrapper.entry(4).contributors).toHaveLength(2);
    expect(WhatsNewWrapper.entry(4).contributors[0]).toHaveTextContent(
      '@someDev',
    );
    expect(WhatsNewWrapper.entry(4).contributors[1]).toHaveTextContent(
      '@nukeop',
    );
  });

  it('does not render contributors when not provided', async () => {
    await WhatsNewWrapper.mount();
    await WhatsNewWrapper.seeMoreButton.click();
    expect(WhatsNewWrapper.entry(3).contributors).toHaveLength(0);
  });

  it('shows tags when present', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.entry(0).tags).toHaveLength(1);
    expect(WhatsNewWrapper.entry(0).tags[0]).toHaveTextContent('Playback');
    expect(WhatsNewWrapper.entry(2).tags).toHaveLength(1);
    expect(WhatsNewWrapper.entry(2).tags[0]).toHaveTextContent('Playlists');
  });

  it('does not render tags when not provided', async () => {
    await WhatsNewWrapper.mount();
    await WhatsNewWrapper.seeMoreButton.click();
    expect(WhatsNewWrapper.entry(1).tags).toHaveLength(0);
    expect(WhatsNewWrapper.entry(3).tags).toHaveLength(0);
  });

  it('shows see more button when there are more entries', async () => {
    await WhatsNewWrapper.mount();
    expect(WhatsNewWrapper.seeMoreButton.element).toHaveTextContent(
      'See more (4 older)',
    );
  });

  it('reveals all entries when see more is clicked', async () => {
    await WhatsNewWrapper.mount();
    await WhatsNewWrapper.seeMoreButton.click();

    expect(WhatsNewWrapper.entries).toHaveLength(7);
    expect(WhatsNewWrapper.entry(5).description).toHaveTextContent(
      'HTTP API for controlling Sonarium from external tools',
    );
    expect(WhatsNewWrapper.entry(6).description).toHaveTextContent(
      'Updated documentation',
    );
  });
});
