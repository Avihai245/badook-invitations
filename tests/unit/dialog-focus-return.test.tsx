// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Dialog, Drawer, Menu } from '@/components/app';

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

// A dialog or drawer opened from a ⋯ menu's item ("edit", "archive"): the item is gone once the menu
// closes, so the focus goes back to the menu's button — not to <body>, ~40 Tab stops from the row (m99-d0).
function FromMenu({ kind }: { kind: 'dialog' | 'drawer' }) {
  const [open, setOpen] = useState(false);
  const Modal = kind === 'dialog' ? Dialog : Drawer;
  return (
    <>
      <button type="button">before</button>
      <Menu
        trigger={<button type="button">more</button>}
        items={[{ label: 'edit', onSelect: () => setOpen(true) }]}
      />
      <Modal open={open} onOpenChange={setOpen} title="t" closeLabel="close">
        <input aria-label="field" />
      </Modal>
    </>
  );
}

describe('opened from a menu’s item', () => {
  beforeEach(() => {
    // Radix measures the menu; jsdom has no ResizeObserver
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  it.each(['dialog', 'drawer'] as const)('a %s gives the focus back to the menu’s button', async (kind) => {
    render(<FromMenu kind={kind} />);
    const more = screen.getByRole('button', { name: 'more' });
    more.focus();
    fireEvent.pointerDown(more, { button: 0 });
    const item = await screen.findByRole('menuitem', { name: 'edit' });
    item.focus();
    fireEvent.click(item);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(more);
  });
});

// A row of the dialog that takes the host somewhere (the publish window's "go to the field"): the dialog
// closes and the field gets the focus — the opener must not take it back a moment later (m13-d0, m99-d6).
function JumpsAway() {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      <input aria-label="venue" ref={field} />
      <button type="button" onClick={() => setOpen(true)}>
        publish
      </button>
      {open ? (
        <Dialog open onOpenChange={setOpen} title="t" closeLabel="close">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              // as useFocusRequest does once the form shows the field: here before Radix's timer that
              // hands the focus back (in a browser busy re-rendering the editor, the frame came first)
              void Promise.resolve().then(() => field.current?.focus());
            }}
          >
            go to the field
          </button>
        </Dialog>
      ) : null}
    </>
  );
}

describe('a dialog whose row moves the focus elsewhere as it closes', () => {
  it('leaves the focus where the row put it', async () => {
    render(<JumpsAway />);
    const opener = screen.getByRole('button', { name: 'publish' });
    opener.focus();
    fireEvent.click(opener);
    const go = await screen.findByRole('button', { name: 'go to the field' });
    fireEvent.click(go);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'venue' })));
    // Radix hands the focus back on a timer after the window is gone: still on the field after it
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'venue' }));
  });
});

// A button disabled while its request runs ("duplicate", "restore", "let's go") loses the focus to <body>
// on the way (Chromium blurs it), and the window that answers — the plan's limit — opens with nothing
// to give it back to (council r17-n0, r21-n0, r22-n1): the control the person pressed gets it back.
function AsyncRefusal({ answer }: { answer: Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button">before</button>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await answer;
          setBusy(false);
          setOpen(true);
        }}
      >
        duplicate
      </button>
      <div>some text</div>
      {open ? <Dialog open onOpenChange={setOpen} title="limit" closeLabel="close" /> : null}
    </>
  );
}

describe('a window that answers a request its button started', () => {
  it('gives the focus back to that button, though the button lost it while it waited', async () => {
    let done = () => {};
    render(<AsyncRefusal answer={new Promise<void>((r) => (done = r))} />);
    const button = screen.getByRole('button', { name: 'duplicate' });
    fireEvent.pointerDown(button);
    button.focus();
    // the focus leaves the button as it is disabled (Chromium blurs it; jsdom can't blur a disabled one)
    button.blur();
    fireEvent.click(button);
    expect(document.activeElement).toBe(document.body);
    await act(async () => done());
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(button);
  });

  it('not when the person pressed somewhere else since (no jump back to an old control)', async () => {
    let done = () => {};
    render(<AsyncRefusal answer={new Promise<void>((r) => (done = r))} />);
    const button = screen.getByRole('button', { name: 'duplicate' });
    button.focus();
    button.blur();
    fireEvent.click(button);
    // a tap on the page's text while it waits: the focus is the page's, not the button's
    fireEvent.pointerDown(screen.getByText('some text'));
    await act(async () => done());
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).not.toBe(button);
  });
});

// A window that takes the place of another in one go (the guest form → the plan's limit, the follow-up →
// the plan's limit): the focus goes back to the button that opened the first, not to <body>.
function Replaced() {
  const [which, setWhich] = useState<'form' | 'limit' | null>(null);
  return (
    <>
      <button type="button">before</button>
      <button type="button" onClick={() => setWhich('form')}>
        add a guest
      </button>
      {which === 'form' ? (
        <Dialog open onOpenChange={(o) => !o && setWhich(null)} title="form" closeLabel="close">
          <button type="button" onClick={() => setWhich('limit')}>
            save
          </button>
        </Dialog>
      ) : null}
      {which === 'limit' ? (
        <Dialog open onOpenChange={(o) => !o && setWhich(null)} title="limit" closeLabel="close" />
      ) : null}
    </>
  );
}

describe('a window opened in place of another', () => {
  it('gives the focus back to the button that opened the first', async () => {
    render(<Replaced />);
    const opener = screen.getByRole('button', { name: 'add a guest' });
    opener.focus();
    fireEvent.click(opener);
    const save = await screen.findByRole('button', { name: 'save' });
    await settle();
    save.focus();
    fireEvent.click(save);
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'limit' })).toBeTruthy());
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(opener);
  });
});
