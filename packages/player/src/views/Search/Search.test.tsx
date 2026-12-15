import { createMemoryHistory, createRouter } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach } from 'vitest';

import App from '../../App';
import { routeTree } from '../../routeTree.gen';
import { providersHost } from '../../services/providersHost';
import { HIDE_SLOP_SETTING_ID } from '../../services/slopFilter';
import { setSetting } from '../../stores/settingsStore';
import { MetadataProviderBuilder } from '../../test/builders/MetadataProviderBuilder';
import { SearchWrapper } from './Search.test-wrapper';

const user = userEvent.setup();

describe('Search view', () => {
  beforeEach(() => {
    providersHost.clear();
  });

  afterEach(async () => {
    await setSetting(HIDE_SLOP_SETTING_ID, true);
  });

  it('(Snapshot) renders the search view', async () => {
    const { asFragment } = await SearchWrapper.mount('test');
    expect(asFragment()).toMatchSnapshot();
  });

  it('executes search when navigating via url search query', async () => {
    const history = createMemoryHistory({
      initialEntries: ['/search?q=hello'],
    });
    const router = createRouter({ routeTree, history });

    render(<App routerProp={router} />);

    expect(await screen.findByTestId('search-view')).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('hello');
  });

  it('shows empty state when no metadata provider is available', async () => {
    await SearchWrapper.mount('test');
    expect(SearchWrapper.emptyState).toBeInTheDocument();
  });

  it('shows a skeleton while search results are loading', async () => {
    const delay = () => new Promise<never>(() => {});
    providersHost.register(
      MetadataProviderBuilder.bioStyleProvider()
        .withId('search-never-resolves')
        .withSearch(delay)
        .build(),
    );

    await SearchWrapper.mount('test');

    expect(await SearchWrapper.findSkeleton()).toBeInTheDocument();
    expect(SearchWrapper.emptyState).not.toBeInTheDocument();
  });

  it('opens the plugin store when clicking the search empty state action', async () => {
    await SearchWrapper.mount('test');
    await SearchWrapper.emptyStateAction.click();
    expect(await SearchWrapper.settingsDialog()).toBeInTheDocument();
    expect(await SearchWrapper.pluginsHeading()).toBeInTheDocument();
  });

  it('shows no results when every result list is an empty array', async () => {
    providersHost.register(
      MetadataProviderBuilder.bioStyleProvider()
        .withId('empty-search-provider')
        .withSearch(async () => ({ albums: [], artists: [], tracks: [] }))
        .build(),
    );

    await SearchWrapper.mount('test');

    expect(await screen.findByTestId('search-no-results')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('omits empty result tabs while keeping non-empty ones', async () => {
    providersHost.register(
      MetadataProviderBuilder.bioStyleProvider()
        .withId('partial-search-provider')
        .withSearch(async () => ({
          albums: [],
          artists: [
            {
              name: 'Only Artist',
              source: { provider: 'partial-search-provider', id: 'artist-1' },
            },
          ],
          tracks: [],
        }))
        .build(),
    );

    await SearchWrapper.mount('test');

    expect(await screen.findByRole('tab', { name: 'Artists' })).toBeVisible();
    expect(
      screen.queryByRole('tab', { name: 'Albums' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('tab', { name: 'Tracks' }),
    ).not.toBeInTheDocument();
  });

  const registerSlopSearchProvider = () => {
    const source = { provider: 'slop-search-provider', id: '1' };
    providersHost.register(
      MetadataProviderBuilder.bioStyleProvider()
        .withId('slop-search-provider')
        .withSearch(async () => ({
          albums: [
            {
              title: 'Suno AI Album',
              artists: [{ name: 'Suno AI', source }],
              source: { ...source, id: 'album-slop' },
            },
            {
              title: 'Real Album',
              artists: [{ name: 'Real Artist', source }],
              source: { ...source, id: 'album-real' },
            },
          ],
          artists: [
            {
              name: '1950 SoulClub',
              source: { ...source, id: 'artist-slop' },
            },
            {
              name: 'Real Artist',
              source: { ...source, id: 'artist-real' },
            },
          ],
          tracks: [
            {
              title: 'AI Generated Song',
              artists: [{ name: 'Real Artist', source }],
              source: { ...source, id: 'track-slop' },
            },
            {
              title: 'Real Song',
              artists: [{ name: 'Real Artist', source }],
              source: { ...source, id: 'track-real' },
            },
          ],
        }))
        .build(),
    );
  };

  it('applies Hide Slop consistently to search tracks, albums and artists', async () => {
    registerSlopSearchProvider();
    await SearchWrapper.mount('test');

    expect(await screen.findByText('Real Album')).toBeVisible();
    expect(screen.queryByText('Suno AI Album')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Artists' }));
    expect(await screen.findByText('Real Artist')).toBeVisible();
    expect(screen.queryByText('1950 SoulClub')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Tracks' }));
    expect(await screen.findByText('Real Song')).toBeVisible();
    expect(screen.queryByText('AI Generated Song')).not.toBeInTheDocument();
  });

  it('shows slop results again when Hide Slop is disabled', async () => {
    await setSetting(HIDE_SLOP_SETTING_ID, false);
    registerSlopSearchProvider();
    await SearchWrapper.mount('test');

    expect(await screen.findByText('Suno AI Album')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Artists' }));
    expect(await screen.findByText('1950 SoulClub')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Tracks' }));
    expect(await screen.findByText('AI Generated Song')).toBeVisible();
  });

  it('encodes route params for ids containing reserved URL characters', async () => {
    const albumId = 'album/with?chars#and space';
    providersHost.register(
      MetadataProviderBuilder.bioStyleProvider()
        .withId('encoded-search-provider')
        .withSearch(async () => ({
          albums: [
            {
              title: 'Encoded Album',
              source: { provider: 'encoded-search-provider', id: albumId },
            },
          ],
        }))
        .build(),
    );
    const history = createMemoryHistory({
      initialEntries: ['/search?q=encoded'],
    });
    const router = createRouter({ routeTree, history });
    render(<App routerProp={router} />);

    await user.click(await screen.findByText('Encoded Album'));

    await waitFor(() => {
      expect(router.state.matches.at(-1)?.params).toMatchObject({
        providerId: 'encoded-search-provider',
        albumId,
      });
    });
  });
});

describe('Search box', () => {
  it('shows the clear button only when there is text', async () => {
    await SearchWrapper.mount();

    expect(SearchWrapper.searchBox.clearButton.element).not.toBeInTheDocument();

    await SearchWrapper.searchBox.type('nirvana');

    expect(SearchWrapper.searchBox.clearButton.element).toBeInTheDocument();
  });

  it('clears the text and refocuses the input when clicking the clear button', async () => {
    await SearchWrapper.mount();
    await SearchWrapper.searchBox.type('nirvana');

    await SearchWrapper.searchBox.clearButton.click();

    expect(SearchWrapper.searchBox.input).toHaveValue('');
    expect(SearchWrapper.searchBox.clearButton.element).not.toBeInTheDocument();
    expect(SearchWrapper.searchBox.input).toHaveFocus();
  });

  it('does not open the popover when clicking the clear button', async () => {
    await SearchWrapper.mount();
    await SearchWrapper.search('nirvana');

    await SearchWrapper.searchBox.clearButton.click();

    expect(SearchWrapper.searchBox.input).toHaveFocus();
    expect(SearchWrapper.searchBox.popover).not.toBeInTheDocument();
  });

  it('clears the text on Escape, then blurs on a second Escape', async () => {
    await SearchWrapper.mount();
    await SearchWrapper.searchBox.type('nirvana');

    await SearchWrapper.searchBox.clear();

    expect(SearchWrapper.searchBox.input).toHaveValue('');
    expect(SearchWrapper.searchBox.input).toHaveFocus();

    await SearchWrapper.searchBox.clear();

    expect(SearchWrapper.searchBox.input).not.toHaveFocus();
  });

  it('shows the last 5 searches in the popover, most recent first', async () => {
    await SearchWrapper.mount();

    const queries = ['one', 'two', 'three', 'four', 'five', 'six'];
    for (const query of queries) {
      await SearchWrapper.search(query);
    }

    await SearchWrapper.searchBox.focus();

    expect(SearchWrapper.searchBox.recentSearches).toEqual([
      'six',
      'five',
      'four',
      'three',
      'two',
    ]);
  });

  it('does not show the popover when there are no recent searches', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.searchBox.focus();

    expect(SearchWrapper.searchBox.popover).not.toBeInTheDocument();
  });

  it('deduplicates recent searches, moving repeats to the top', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.search('nirvana');
    await SearchWrapper.search('pixies');
    await SearchWrapper.search('nirvana');

    await SearchWrapper.searchBox.focus();

    expect(SearchWrapper.searchBox.recentSearches).toEqual([
      'nirvana',
      'pixies',
    ]);
  });

  it('clears the recent searches when clicking the clear history button', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.search('nirvana');
    await SearchWrapper.searchBox.focus();

    await SearchWrapper.searchBox.clearHistoryButton.click();

    expect(SearchWrapper.searchBox.recentSearches).toEqual([]);
    expect(
      SearchWrapper.searchBox.clearHistoryButton.element,
    ).not.toBeInTheDocument();
  });

  it('navigates to a recent search when clicking it', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.search('nirvana');
    await SearchWrapper.search('pixies');

    await SearchWrapper.searchBox.focus();
    await SearchWrapper.searchBox.clickRecentSearch('nirvana');

    expect(await SearchWrapper.findSearchQuery('nirvana')).toBeVisible();
    await waitFor(() => {
      expect(SearchWrapper.searchBox.input).toHaveValue('nirvana');
    });
  });

  it('navigates to a recent search with arrow keys and Enter', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.search('one');
    await SearchWrapper.search('two');
    await SearchWrapper.search('three');

    await SearchWrapper.searchBox.focus();
    await SearchWrapper.searchBox.highlightNext();
    await SearchWrapper.searchBox.highlightNext();

    expect(SearchWrapper.searchBox.highlightedRecentSearch).toBe('two');

    await SearchWrapper.searchBox.selectHighlighted();

    expect(await SearchWrapper.findSearchQuery('two')).toBeVisible();
    await waitFor(() => {
      expect(SearchWrapper.searchBox.input).toHaveValue('two');
    });
  });

  it('keeps a single highlight across keyboard and mouse', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.search('one');
    await SearchWrapper.search('two');
    await SearchWrapper.search('three');

    await SearchWrapper.searchBox.focus();
    await SearchWrapper.searchBox.highlightNext();

    expect(SearchWrapper.searchBox.highlightedRecentSearches).toEqual([
      'three',
    ]);

    await SearchWrapper.searchBox.hoverRecentSearch('one');

    expect(SearchWrapper.searchBox.highlightedRecentSearches).toEqual(['one']);
  });

  it('searches the typed text when pressing Enter after hovering over a recent search', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.search('one');
    await SearchWrapper.search('two');

    await SearchWrapper.searchBox.focus();
    await SearchWrapper.searchBox.hoverRecentSearch('one');
    await SearchWrapper.searchBox.replaceText('radiohead');

    expect(SearchWrapper.searchBox.highlightedRecentSearches).toEqual([]);

    await user.keyboard('{Enter}');

    expect(await SearchWrapper.findSearchQuery('radiohead')).toBeVisible();
  });

  it('reflects the query from the URL', async () => {
    await SearchWrapper.mount();

    await SearchWrapper.navigateToSearch('aphex twin');

    await waitFor(() => {
      expect(SearchWrapper.searchBox.input).toHaveValue('aphex twin');
    });
  });

  it('restores the previous query when navigating back', async () => {
    await SearchWrapper.mount('boards of canada');

    await SearchWrapper.searchBox.replaceText('autechre');
    SearchWrapper.searchBox.input.focus();
    await user.keyboard('{Enter}');
    await screen.findByTestId('search-view');

    SearchWrapper.goBack();

    await waitFor(() => {
      expect(SearchWrapper.searchBox.input).toHaveValue('boards of canada');
    });
  });
});
