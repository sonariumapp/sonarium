import { fireEvent, render, screen } from '@testing-library/react';

import { STRICT_OFFLINE_SETTING_ID } from '../services/privacyGuard';
import { setSetting } from '../stores/settingsStore';
import { PluginIconComponent } from './PluginIcon';

describe('PluginIconComponent', () => {
  it('renders a monogram when the plugin has no icon', () => {
    render(<PluginIconComponent name="YouTube Music" icon={undefined} />);

    expect(screen.getByTestId('plugin-icon-monogram')).toHaveTextContent('YM');
  });

  it('renders the monogram when the remote icon fails', () => {
    render(
      <PluginIconComponent
        name="Last.fm Scrobbler"
        icon={{ type: 'link', link: 'https://example.com/icon.png' }}
      />,
    );

    fireEvent.error(
      screen.getByRole('img', { name: 'Last.fm Scrobbler icon' }),
    );

    expect(screen.getByTestId('plugin-icon-monogram')).toHaveTextContent('LF');
  });

  it('renders the remote icon when it is available', () => {
    render(
      <PluginIconComponent
        name="YouTube Music"
        icon={{ type: 'link', link: 'https://example.com/icon.png' }}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'YouTube Music icon' }),
    ).toHaveAttribute('src', 'https://example.com/icon.png');
  });

  it('falls back to the monogram when remote icons are blocked by strict offline', async () => {
    await setSetting(STRICT_OFFLINE_SETTING_ID, true);
    try {
      render(
        <PluginIconComponent
          name="YouTube Music"
          icon={{ type: 'link', link: 'https://example.com/icon.png' }}
        />,
      );

      expect(screen.queryByRole('img')).not.toBeInTheDocument();
      expect(screen.getByTestId('plugin-icon-monogram')).toHaveTextContent(
        'YM',
      );
    } finally {
      await setSetting(STRICT_OFFLINE_SETTING_ID, false);
    }
  });

  it('renders the puzzle only when there is no name to monogram', () => {
    render(<PluginIconComponent name="   " icon={undefined} />);

    expect(screen.getByTestId('plugin-icon-fallback')).toBeInTheDocument();
  });
});
