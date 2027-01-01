import { openUrl } from '@tauri-apps/plugin-opener';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { SocialLinks } from './SocialLinks';

vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: vi.fn(),
}));

describe('SocialLinks', () => {
  beforeEach(() => {
    vi.mocked(openUrl).mockClear();
  });

  it('(Snapshot) renders the sonarium social link buttons', () => {
    const { asFragment } = render(<SocialLinks />);
    expect(asFragment()).toMatchSnapshot();
  });

  it('opens the Sonarium GitHub URL when GitHub button is clicked', async () => {
    render(<SocialLinks />);

    const buttons = screen.getAllByRole('button');
    await userEvent.click(buttons[0]);

    expect(openUrl).toHaveBeenCalledWith(
      'https://github.com/sonariumapp/sonarium',
    );
  });

  it('opens the Sonarium website URL when Website button is clicked', async () => {
    render(<SocialLinks />);

    const buttons = screen.getAllByRole('button');
    await userEvent.click(buttons[1]);

    expect(openUrl).toHaveBeenCalledWith('https://sonariumapp.github.io');
  });
});
