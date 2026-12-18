// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { Dialog, Drawer, Menu, ToastProvider, useToast } from '@/components/app';

// Toasts over what the person is doing: a toast is a Radix layer too, the newest one, so it took the
// Escape meant for the dialog under it (r34-n0, r36-n1); after its "Undo" the focus stayed on the list
// of toasts, where it holds every toast's timer, and the next toast never went (r60-n1); and toasts
// covered a menu at the bottom of the screen and the guests' selection bar on a phone (r58-n1, r40-n0).

afterEach(cleanup);

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));
const toasts = () => document.querySelectorAll('ol li');
const viewport = () => document.querySelector('ol') as HTMLOListElement;

function Modal({ kind, onClosed }: { kind: 'dialog' | 'drawer'; onClosed: () => void }) {
  const [open, setOpen] = useState(true);
  const { toast } = useToast();
  const Window = kind === 'dialog' ? Dialog : Drawer;
  return (
    <Window
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) onClosed();
      }}
      title="window"
      closeLabel="close"
    >
      <button type="button" onClick={() => toast({ title: 'copied', duration: 60_000 })}>
        copy
      </button>
    </Window>
  );
}

describe.each(['dialog', 'drawer'] as const)('a toast shown over an open %s', (kind) => {
  it('one Escape closes the window', async () => {
    let closed = 0;
    render(
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <Modal kind={kind} onClosed={() => closed++} />
      </ToastProvider>,
    );
    const copy = await screen.findByRole('button', { name: 'copy' });
    copy.focus();
    fireEvent.click(copy);
    await waitFor(() => expect(toasts()).toHaveLength(1));
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(closed).toBe(1);
  });
});

function Undo() {
  const { toast } = useToast();
  return (
    <button
      type="button"
      onClick={() =>
        toast({
          title: 'deleted',
          duration: 60_000,
          action: {
            label: 'undo',
            altText: 'undo',
            onClick: () => setTimeout(() => toast({ title: 'restored', duration: 80 }), 20),
          },
        })
      }
    >
      delete
    </button>
  );
}

describe('a toast closed from inside it (its action, its X)', () => {
  const undoThen = async (press: (undo: HTMLElement) => void) => {
    render(
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <Undo />
      </ToastProvider>,
    );
    const del = screen.getByRole('button', { name: 'delete' });
    del.focus();
    fireEvent.click(del);
    const undo = await screen.findByRole('button', { name: 'undo' });
    // the focus is on the button (Tab or F8 from the keyboard; a tap or a click puts it there too)
    undo.focus();
    press(undo);
    return del;
  };

  it('from the keyboard: the focus goes back where it was, and the next toast goes by itself', async () => {
    const del = await undoThen((undo) => {
      fireEvent.keyDown(undo, { key: 'Enter' });
      fireEvent.click(undo);
    });
    expect(document.activeElement).toBe(del);
    await screen.findByText('restored');
    await waitFor(() => expect(screen.queryByText('restored')).toBeNull(), { timeout: 2000 });
  });

  it('with a tap: the focus leaves the toasts (no field gets it back), and the next toast goes by itself', async () => {
    await undoThen((undo) => {
      fireEvent.pointerDown(undo);
      fireEvent.click(undo);
    });
    expect(document.activeElement).not.toBe(viewport());
    expect(viewport().parentElement?.contains(document.activeElement)).toBe(false);
    await screen.findByText('restored');
    await waitFor(() => expect(screen.queryByText('restored')).toBeNull(), { timeout: 2000 });
  });
});

describe('toasts and what sits at the bottom of the screen', () => {
  it('sit above an element marked data-toast-above near the bottom', async () => {
    function Bar() {
      const { toast } = useToast();
      return (
        <div data-toast-above data-testid="bar">
          <button type="button" onClick={() => toast({ title: 'updated' })}>
            language
          </button>
        </div>
      );
    }
    render(
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <Bar />
        <div data-toast-above data-testid="high" />
      </ToastProvider>,
    );
    const box = (top: number, height: number) =>
      ({ top, bottom: top + height, height, left: 0, right: 390, width: 390, x: 0, y: top }) as DOMRect;
    // the bar stuck near the bottom of a 844px screen; another one up the page, clear of the toasts
    screen.getByTestId('bar').getBoundingClientRect = () => box(678, 90);
    screen.getByTestId('high').getBoundingClientRect = () => box(200, 90);
    window.innerHeight = 844;
    fireEvent.click(screen.getByRole('button', { name: 'language' }));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(viewport().style.bottom).toBe('max(var(--app-toast-bottom, 0px), 166px)');
  });

  it('an open menu is drawn over the toasts', async () => {
    render(
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <Menu trigger={<button type="button">more</button>} items={[{ label: 'delete' }]} />
      </ToastProvider>,
    );
    const trigger = screen.getByRole('button', { name: 'more' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
    const menu = await screen.findByRole('menu');
    const z = (el: Element) => Number(/(?:^|\s)z-\[(\d+)\]/.exec(el.className)?.[1]);
    expect(z(menu)).toBeGreaterThan(z(viewport()));
  });
});
