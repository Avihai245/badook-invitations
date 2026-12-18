// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStore, type StoredItem } from '@/features/live-gallery/client/idb';
import { Uploader, type Snapshot } from '@/features/live-gallery/client/uploader';
import type { QueueItem } from '@/features/live-gallery/queue';
import { GuestTextProvider } from '@/features/live-gallery/ui/guest-text';
import { NameSheet } from '@/features/live-gallery/ui/guest/NameSheet';
import { QueuePanel } from '@/features/live-gallery/ui/guest/QueuePanel';
import { galleryGuestHe as HE } from '@/lib/i18n/gallery-guest.he';
import { GALLERY_GUEST } from '@/lib/i18n/gallery-guest';

// The guest's upload, when something holds it (council m67-d1, d2, d3): the server's limit on uploads
// (429) isn't "the connection is weak"; a full gallery says so on the pill; and closing the details or
// the name sheet gives the focus back to the button that opened it, not to the top of the page.

const TOKEN = 'tok_ABCDEFGHIJKLMNOPQRST';

function queued(localId: string, at: number): StoredItem {
  return {
    gallery: TOKEN,
    localId,
    kind: 'image',
    createdAt: at,
    remoteId: null,
    stage: 'queued',
    parts: { original: { type: 'image/jpeg', size: 1000, done: false } },
    meta: { width: 400, height: 300, durationMs: null, takenAt: null },
    metrics: null,
    result: null,
    attempts: 0,
    nextAt: 0,
    error: null,
    sent: 0,
  };
}

/** A queue of two photos whose first reservation the server answers with `status` and `body`. */
async function refusedWith(status: number, body: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ ok: false, ...body }), { status })),
  );
  const store = await openStore();
  await store.put(queued('a', 1));
  await store.put(queued('b', 2));
  const u = new Uploader({
    token: TOKEN,
    store,
    uploader: 'device0123456789abcdef',
    code: () => null,
    name: () => null,
    guest: null,
    onChange: () => undefined,
  });
  await u.start();
  return u;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the uploader, refused', () => {
  it("too many uploads just now (429): waits and tries again, as 'rate' — not a network error", async () => {
    const u = await refusedWith(429, { code: 'rate' });
    await waitFor(() => expect(u.snapshot().items.every((i) => i.attempts === 1)).toBe(true));
    const items = u.snapshot().items;
    u.stop();
    expect(items.map((i) => [i.stage, i.error])).toEqual([
      ['queued', 'rate'],
      ['queued', 'rate'],
    ]);
    expect(u.snapshot().blocked).toBeNull();
  });

  it('a full gallery (no room left) blocks the queue as full, which the pill says', async () => {
    const u = await refusedWith(409, { code: 'full', left: 0 });
    await waitFor(() => expect(u.snapshot().blocked).toBe('full'));
    const items = u.snapshot().items;
    u.stop();
    expect(items.map((i) => [i.stage, i.error])).toEqual([
      ['failed', 'full'],
      ['failed', 'full'],
    ]);
  });

  it('a batch bigger than the room left fails alone: the queue may go on', async () => {
    const u = await refusedWith(409, { code: 'full', left: 3 });
    await waitFor(() => expect(u.snapshot().items.every((i) => i.stage === 'failed')).toBe(true));
    const blocked = u.snapshot().blocked;
    u.stop();
    expect(blocked).toBeNull();
  });
});

const snapshot = (items: QueueItem[], over: Partial<Snapshot> = {}): Snapshot => ({
  items,
  preparing: 0,
  blocked: null,
  online: true,
  passive: false,
  persistent: true,
  ...over,
});

function Panel({ items, over }: { items: QueueItem[]; over?: Partial<Snapshot> }) {
  return (
    <GuestTextProvider locale="he">
      <button type="button">before</button>
      <QueuePanel
        snapshot={snapshot(items, over)}
        items={items}
        thumbnail={async () => null}
        onRetry={() => undefined}
        onRemove={() => undefined}
        onClear={() => undefined}
        raised
      />
    </GuestTextProvider>
  );
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe('the upload pill', () => {
  it('says the uploads wait for the limit, not that the connection is weak', () => {
    const waiting = { ...queued('a', 1), attempts: 1, error: 'rate', nextAt: Date.now() + 60_000 };
    render(<Panel items={[waiting]} />);
    const pill = screen.getByTestId('upload-progress');
    expect(pill.textContent).toContain(HE.progress.rate);
    expect(pill.textContent).not.toContain(HE.progress.retrying);
  });

  it('a weak connection still says so', () => {
    const waiting = { ...queued('a', 1), attempts: 1, error: 'network', nextAt: Date.now() + 60_000 };
    render(<Panel items={[waiting]} />);
    expect(screen.getByTestId('upload-progress').textContent).toContain(HE.progress.retrying);
  });

  it('a full gallery: why nothing went up', () => {
    const full = { ...queued('a', 1), stage: 'failed' as const, error: 'full' };
    render(<Panel items={[full, { ...full, localId: 'b' }]} over={{ blocked: 'full' }} />);
    expect(screen.getByTestId('upload-progress').textContent).toContain(HE.progress.full);
  });

  it('closing its details gives the focus back to the pill', async () => {
    render(<Panel items={[queued('a', 1)]} />);
    const pill = screen.getByTestId('upload-progress');
    pill.focus();
    fireEvent.click(pill);
    await waitFor(() => expect(screen.getByTestId('upload-details')).toBeTruthy());
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('upload-details')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(pill);
  });
});

/** The guest page's part: the share button opens the sheet (after the notice the focus is nowhere). */
function Sheet({ lostFocus = false }: { lostFocus?: boolean }) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  return (
    <GuestTextProvider locale="he">
      <button
        type="button"
        onClick={(e) => {
          opener.current = e.currentTarget;
          // the legal notice came first and took its focus away with it
          if (lostFocus) (document.activeElement as HTMLElement | null)?.blur();
          setOpen(true);
        }}
      >
        post
      </button>
      <NameSheet
        open={open}
        mode="first"
        name=""
        instagram=""
        onClose={() => setOpen(false)}
        onDone={() => setOpen(false)}
        returnFocus={opener}
      />
    </GuestTextProvider>
  );
}

describe('the name sheet', () => {
  for (const lostFocus of [false, true])
    it(`Escape gives the focus back to the share button${lostFocus ? ' (opened after the notice)' : ''}`, async () => {
      render(<Sheet lostFocus={lostFocus} />);
      const post = screen.getByRole('button', { name: 'post' });
      post.focus();
      fireEvent.click(post);
      await waitFor(() => expect(screen.getByTestId('name-sheet')).toBeTruthy());
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('name-sheet')).toBeNull());
      await settle();
      expect(document.activeElement).toBe(post);
    });

  it('every language has the limit line', () => {
    for (const dict of Object.values(GALLERY_GUEST)) expect(dict.progress.rate).toBeTruthy();
  });
});
