import { render } from '@testing-library/react';

import { SonariumJamError } from './SonariumJamError';

const labels = {
  title: 'Could not connect',
  subtitle: 'Make sure Sonarium is running',
};

describe('SonariumJamError', () => {
  it('(Snapshot) renders with labels', () => {
    const { container } = render(<SonariumJamError labels={labels} />);
    expect(container).toMatchSnapshot();
  });
});
