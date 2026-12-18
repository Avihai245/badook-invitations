// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import type { PlanIdea, PlanView } from '@/features/planning/model/plan';
import { useIdeas } from '@/features/planning/ui/ideas/useIdeas';
import { PlanProvider, usePlan } from '@/features/planning/ui/PlanProvider';
import { DELETE_UNDO_MS } from '@/features/planning/ui/useDeferredDelete';
import { UiProvider } from '@/lib/i18n/provider';
import { planningIdeasHe as T } from '@/lib/i18n/planning-ideas.he';
import { planningHe } from '@/lib/i18n/planning.he';

// Deleting a card of the ideas board (jsdom, the server faked), the way the tasks do it: the card leaves
// the board at once and the delete is sent only when the Undo window runs out, so Undo makes nothing
// again and the card keeps its links to the task, vendor or budget line it became (M61). Leaving sends
// a waiting delete at once; a delete that fails puts the card back.

const C = planningHe.common;
const ID = '11111111-1111-4111-8111-111111111111';
const LINKED = '44444444-4444-4444-8444-444444444441';
const NOTE = '44444444-4444-4444-8444-444444444442';
const TASK = '55555555-5555-4555-8555-555555555551';
const VENDOR = '55555555-5555-4555-8555-555555555552';
const ITEM = '55555555-5555-4555-8555-555555555553';

const idea = (over: Partial<PlanIdea> & { id: string }): PlanIdea => ({
  type: 'note',
  title: null,
  body: null,
  url: null,
  ogPreview: null,
  imagePath: null,
  color: 'default',
  tags: [],
  pinned: false,
  items: [],
  linkedTaskId: null,
  linkedVendorId: null,
  linkedBudgetItemId: null,
  sort: 0,
  createdAt: '2026-10-01T10:00:00+00:00',
  ...over,
});
// a card that became a task, a vendor and a budget line
const linked = idea({
  id: LINKED,
  title: 'אולם בגליל',
  color: 'brand',
  tags: ['אולם'],
  pinned: true,
  sort: -20,
  linkedTaskId: TASK,
  linkedVendorId: VENDOR,
  linkedBudgetItemId: ITEM,
});
const note = idea({
  id: NOTE,
  type: 'list',
  title: 'לקנות',
  items: [{ text: 'נרות', done: false }],
  sort: 10,
});

const view = (ideas: PlanIdea[]): PlanView =>
  ({
    invitation: {
      id: ID,
      slug: 's',
      status: 'published',
      eventType: 'wedding',
      date: '2027-06-17',
      timezone: 'Asia/Jerusalem',
      rsvpDeadline: null,
    },
    settings: null,
    tasks: [],
    categories: [],
    items: [],
    payments: [],
    vendors: [],
    ideas,
    today: '2026-10-03',
    features: { ai: true, export: true, templates: false, seating: true, checkin: true },
  }) as unknown as PlanView;

type Sent = { url: string; body: Record<string, unknown>; keepalive: boolean };
let sent: Sent[];
/** the cards the server has */
let stored: Map<string, PlanIdea>;
/** the status the next delete answers with */
let deleteStatus: number;
/** a delete sent as the page closes gets no answer: the page is gone (a reload) */
let closing: boolean;

function fakeServer(ideas: PlanIdea[], status = 200) {
  sent = [];
  stored = new Map(ideas.map((i) => [i.id, i]));
  deleteStatus = status;
  closing = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sent.push({ url, body, keepalive: init?.keepalive === true });
      if (closing && init?.keepalive) return new Promise<never>(() => {});
      let status = 200;
      let answer: Record<string, unknown> = { ok: true };
      if (body.op === 'save') {
        const given = body.idea as Partial<PlanIdea> & { id: string };
        const saved = { ...idea({ id: given.id }), ...stored.get(given.id), ...given };
        stored.set(saved.id, saved);
        answer = { ok: true, idea: saved };
      } else if (body.op === 'delete') {
        status = deleteStatus;
        if (status === 200) for (const id of body.ids as string[]) stored.delete(id);
        answer = status === 200 ? { ok: true, deleted: 1 } : { ok: false, code: 'server_error' };
      }
      return { status, ok: status < 300, json: async () => answer };
    }),
  );
}

function mount(ideas: PlanIdea[] = [linked, note], status = 200) {
  fakeServer(ideas, status);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <UiProvider locale="he">
      <ToastProvider label="alert" viewportLabel="alerts" closeLabel="close">
        <PlanProvider id={ID} initial={view(ideas)}>
          {children}
        </PlanProvider>
      </ToastProvider>
    </UiProvider>
  );
  return renderHook(() => ({ api: useIdeas(), plan: usePlan() }), { wrapper });
}
type Mounted = ReturnType<typeof mount>;

const ids = (h: Mounted) => h.result.current.plan.view.ideas.map((i) => i.id);
const find = (h: Mounted, id: string) => h.result.current.plan.view.ideas.find((i) => i.id === id)!;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const deletes = () => sent.filter((s) => s.body.op === 'delete');
const undoButtons = () => screen.queryAllByRole('button', { name: C.undo });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  window.localStorage.clear();
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('deleting a card, with Undo', () => {
  it('a card that became a task, a vendor and a budget line leaves at once, nothing is sent while Undo is possible, and Undo brings it back with its links', async () => {
    const h = mount();
    const before = find(h, LINKED);
    act(() => h.result.current.api.remove(before));
    expect(ids(h)).toEqual([NOTE]);
    expect(h.result.current.api.ideas.map((i) => i.id)).toEqual([NOTE]);
    // the delete is not on the server yet: the line does not say "saved"
    expect(h.result.current.plan.status).toBe('saving');
    expect(sent).toHaveLength(0);
    expect(screen.getAllByText(T.toast.deleted).length).toBeGreaterThan(0);

    fireEvent.click(undoButtons()[0]!);
    expect(find(h, LINKED)).toEqual(before);
    expect(find(h, LINKED)).toMatchObject({
      linkedTaskId: TASK,
      linkedVendorId: VENDOR,
      linkedBudgetItemId: ITEM,
    });
    // in its place on the board (pinned first)
    expect(h.result.current.api.ideas.map((i) => i.id)).toEqual([LINKED, NOTE]);
    expect(h.result.current.plan.status).toBe('saved');
    expect(screen.getAllByText(T.toast.restored).length).toBeGreaterThan(0);
    await advance(DELETE_UNDO_MS * 2);
    // nothing deleted, nothing made again: the server's card is the same card, links and all
    expect(sent).toHaveLength(0);
    expect(stored.get(LINKED)).toEqual(before);
  });

  it('the delete goes out when the window runs out, and its Undo goes with it', async () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    await advance(DELETE_UNDO_MS - 1);
    expect(sent).toHaveLength(0);
    await advance(1);
    expect(deletes()).toEqual([
      { url: `/api/invitations/${ID}/planning/ideas`, body: { op: 'delete', ids: [NOTE] }, keepalive: false },
    ]);
    expect(stored.has(NOTE)).toBe(false);
    expect(h.result.current.plan.status).toBe('saved');
    expect(ids(h)).toEqual([LINKED]);
    await advance(500);
    expect(undoButtons()).toHaveLength(0);
  });

  it('a delete that does not go through puts the card back and says so', async () => {
    const h = mount();
    deleteStatus = 500;
    act(() => h.result.current.api.remove(find(h, LINKED)));
    await advance(DELETE_UNDO_MS);
    expect(deletes()).toHaveLength(1);
    expect(find(h, LINKED)).toEqual(linked);
    expect(h.result.current.plan.status).toBe('failed');
    expect(screen.getAllByText(T.toast.deleteFailed).length).toBeGreaterThan(0);
  });

  it('a card whose delete is waiting stays off the board when the plan is read again, and a change to it sends nothing', async () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    act(() => h.result.current.plan.setView((v) => ({ ...v, ideas: [...v.ideas, { ...note }] })));
    expect(ids(h)).toEqual([LINKED]);
    act(() => h.result.current.api.tick(NOTE, 0));
    let saved = true;
    await act(async () => {
      saved = await h.result.current.api.save(NOTE, { title: 'שם אחר' });
    });
    expect(saved).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

describe('leaving before the Undo window runs out', () => {
  it('another screen of the app (the board unmounts): the delete goes out at once', () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    h.unmount();
    expect(deletes()).toEqual([
      { url: `/api/invitations/${ID}/planning/ideas`, body: { op: 'delete', ids: [NOTE] }, keepalive: true },
    ]);
  });

  it('closing the page sends every waiting delete in one request, with keepalive, once', async () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    act(() => h.result.current.api.remove(find(h, LINKED)));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0]).toMatchObject({ keepalive: true, body: { op: 'delete' } });
    expect((deletes()[0]!.body.ids as string[]).sort()).toEqual([LINKED, NOTE].sort());
    expect(h.result.current.plan.status).toBe('saved');
    await advance(DELETE_UNDO_MS * 2);
    expect(deletes()).toHaveLength(1);
  });

  it('another app on a phone (the page goes out of view): the delete goes out at once, and a refused one comes back', async () => {
    const h = mount();
    deleteStatus = 500;
    act(() => h.result.current.api.remove(find(h, LINKED)));
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    visibility.mockRestore();
    expect(deletes()).toEqual([
      expect.objectContaining({ body: { op: 'delete', ids: [LINKED] }, keepalive: true }),
    ]);
    // back on the page: the server kept it, so the card is back with its links
    await advance(0);
    expect(find(h, LINKED)).toEqual(linked);
    expect(screen.getAllByText(T.toast.deleteFailed).length).toBeGreaterThan(0);
  });
});

describe('a reload in the Undo window (r58-n0)', () => {
  /** The reload: its request reads the plan, then the old page closes and sends the waiting delete. */
  function reload(h: Mounted) {
    closing = true;
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    h.unmount();
    expect(deletes()).toEqual([
      expect.objectContaining({ body: { op: 'delete', ids: [NOTE] }, keepalive: true }),
    ]);
  }

  it('the page that comes up keeps the deleted card off, though the plan it read still has it, and sends its delete again', async () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    reload(h);
    // the new page, with the plan as it was read before the delete landed
    const again = mount([linked, note]);
    expect(ids(again)).toEqual([LINKED]);
    expect(again.result.current.api.ideas.map((i) => i.id)).toEqual([LINKED]);
    await advance(0);
    expect(deletes()).toEqual([
      { url: `/api/invitations/${ID}/planning/ideas`, body: { op: 'delete', ids: [NOTE] }, keepalive: false },
    ]);
    expect(stored.has(NOTE)).toBe(false);
    expect(again.result.current.plan.status).toBe('saved');
    expect(ids(again)).toEqual([LINKED]);
    // done with: the next page has nothing to send again
    again.unmount();
    const third = mount([linked, note]);
    await advance(0);
    expect(deletes()).toHaveLength(0);
    expect(ids(third)).toEqual([LINKED, NOTE]);
  });

  it('a delete the server refuses then brings the card back and says so', async () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    reload(h);
    const again = mount([linked, note], 500);
    expect(ids(again)).toEqual([LINKED]);
    await advance(0);
    expect(ids(again).sort()).toEqual([LINKED, NOTE].sort());
    expect(screen.getAllByText(T.toast.deleteFailed).length).toBeGreaterThan(0);
  });

  it('a card Undo brought back stays after a reload, and nothing is deleted', async () => {
    const h = mount();
    act(() => h.result.current.api.remove(find(h, NOTE)));
    fireEvent.click(undoButtons()[0]!);
    h.unmount();
    expect(deletes()).toHaveLength(0);
    const again = mount([linked, note]);
    await advance(0);
    expect(ids(again)).toEqual([LINKED, NOTE]);
    expect(deletes()).toHaveLength(0);
  });
});
