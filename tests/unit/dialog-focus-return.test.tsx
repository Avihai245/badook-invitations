// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Dialog } from '@/components/app';

// A dialog opened from outside (controlled, no trigger of its own) gives the focus back to whatever had it
// as it opened — the button that opened it — instead of <body>, where a keyboard or screen-reader user
// would start again from the top of the page. One whose opener is gone by then leaves it to Radix.

afterEach(cleanup);

function Screen({ unmountOpener = false }: { unmountOpener?: boolean }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(true);
  return (
    <>
      <button type="button">before</button>
      {shown ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            if (unmountOpener) setShown(false);
          }}
        >
          open
        </button>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen} title="t" closeLabel="close">
        <input aria-label="field" />
      </Dialog>
    </>
  );
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe('a controlled dialog without a trigger', () => {
  it('gives the focus back to the button that opened it', async () => {
    render(<Screen />);
    const opener = screen.getByRole('button', { name: 'open' });
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(opener);
  });

  it('leaves the focus to Radix when the opener is no longer on the page', async () => {
    render(<Screen unmountOpener />);
    const opener = screen.getByRole('button', { name: 'open' });
    opener.focus();
    fireEvent.click(opener);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).not.toBe(opener);
  });
});
