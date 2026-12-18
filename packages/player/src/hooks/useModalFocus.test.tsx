import { fireEvent, render, screen } from '@testing-library/react';
import { FC, useRef, useState } from 'react';

import { useModalFocus } from './useModalFocus';

const SheetHarness: FC = () => {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(open, panelRef);

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open sheet
      </button>
      {open && (
        <div ref={panelRef} role="dialog" aria-modal="true" tabIndex={-1}>
          <button type="button" onClick={() => setOpen(false)}>
            First
          </button>
          <button type="button" onClick={() => setOpen(false)}>
            Last
          </button>
        </div>
      )}
    </div>
  );
};

describe('useModalFocus', () => {
  it('focuses the open sheet, traps Tab, and restores focus on close', () => {
    render(<SheetHarness />);
    const trigger = screen.getByRole('button', { name: 'Open sheet' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus();

    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });

    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(last).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();

    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(first).toHaveFocus();

    fireEvent.click(first);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });
});
