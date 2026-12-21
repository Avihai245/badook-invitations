// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChat } from '@/features/agent-exec/client/AgentChat.client';
import { AGENT_CHANGED, HANDOFF, isStudioPath } from '@/features/agent-exec/client/events';
import type { AgentEvent } from '@/features/agent-exec/types';
import { UiProvider } from '@/lib/i18n/provider';

// The studio (docs/chat-agent/ANALYSIS-3.md): the bubble hands a request on to the studio page, which
// sends it there in the same conversation; the studio's chat says what changed so its invitation reads
// the draft again; the designs come as posters to tap; no bubble over the studio.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const nav = vi.hoisted(() => ({ path: '/app/invitations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }));
const refresh = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ refresh, push }),
  useSearchParams: () => new URLSearchParams(),
}));

const ndjson = (events: AgentEvent[]) =>
  new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', { status: 200 });

const THREAD = '33333333-3333-4333-8333-333333333333';
const EVENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const STUDIO = `/app/invitations/${EVENT}/agent`;

describe('the studio', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    sessionStorage.clear();
    fetchMock.mockReset();
    refresh.mockReset();
    push.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    Element.prototype.scrollTo = () => undefined;
    nav.path = `/app/invitations/${EVENT}`;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('knows its paths', () => {
    expect(isStudioPath('/app/agent')).toBe(true);
    expect(isStudioPath(STUDIO)).toBe(true);
    expect(isStudioPath(`/app/invitations/${EVENT}/edit`)).toBe(false);
    expect(isStudioPath('/app/invitations')).toBe(false);
  });

  it('the bubble hands a change on: the request is kept and the studio opens after the turn', async () => {
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { type: 'thread', threadId: THREAD, invitationId: EVENT },
        { type: 'open', href: STUDIO, request: 'תחליף לי עיצוב' },
        { type: 'text', text: 'פותח את הסטודיו.' },
        { type: 'done' },
      ]),
    );
    render(
      <UiProvider locale="he">
        <AgentChat />
      </UiProvider>,
    );
    fireEvent.click(screen.getByTestId('agent-launcher'));
    fireEvent.change(screen.getByTestId('agent-input'), { target: { value: 'תחליף לי עיצוב' } });
    fireEvent.keyDown(screen.getByTestId('agent-input'), { key: 'Enter' });
    await screen.findByText('פותח את הסטודיו.');
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toMatchObject({ surface: 'bubble' });
    await waitFor(() => expect(push).toHaveBeenCalledWith(STUDIO));
    const handoff = JSON.parse(sessionStorage.getItem(HANDOFF)!) as { request: string };
    expect(handoff.request).toBe('תחליף לי עיצוב');
    // the conversation goes with it
    expect(sessionStorage.getItem('badook:agent-exec')).toContain('פותח את הסטודיו.');
  });

  it('no bubble over the studio', () => {
    nav.path = STUDIO;
    render(
      <UiProvider locale="he">
        <AgentChat />
      </UiProvider>,
    );
    expect(screen.queryByTestId('agent-launcher')).toBeNull();
  });

  it('the studio sends the handed-on request in the same conversation, and its invitation hears of the change', async () => {
    nav.path = STUDIO;
    sessionStorage.setItem(
      'badook:agent-exec',
      JSON.stringify({ threadId: THREAD, items: [{ kind: 'user', text: 'תחליף לי עיצוב' }] }),
    );
    sessionStorage.setItem(HANDOFF, JSON.stringify({ at: Date.now(), request: 'תחליף לי עיצוב' }));
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { type: 'thread', threadId: THREAD, invitationId: EVENT },
        { type: 'changed', what: 'draft' },
        { type: 'text', text: 'החלפתי.' },
        { type: 'done' },
      ]),
    );
    const heard = vi.fn();
    window.addEventListener(AGENT_CHANGED, heard);
    render(
      <UiProvider locale="he">
        <AgentChat mode="page" invitationId={EVENT} eventName="דנה ויואב" aside={<div>invitation</div>} />
      </UiProvider>,
    );
    await screen.findByText('החלפתי.');
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      threadId: THREAD,
      invitationId: EVENT,
      text: 'תחליף לי עיצוב',
      surface: 'studio',
    });
    expect(sessionStorage.getItem(HANDOFF)).toBeNull();
    // the host's words show once (they were in the conversation already)
    expect(screen.getAllByText('תחליף לי עיצוב')).toHaveLength(1);
    await waitFor(() => expect(heard).toHaveBeenCalled());
    expect((heard.mock.calls[0]![0] as CustomEvent).detail).toEqual({ what: ['draft'] });
    window.removeEventListener(AGENT_CHANGED, heard);
    // a phone on the chat: the change is one tap away
    fireEvent.click(screen.getByTestId('studio-see-change'));
    expect(screen.getByTestId('studio-toggle').getAttribute('aria-pressed')).toBe('true');
  });

  it('a stale hand-off is not sent', () => {
    nav.path = STUDIO;
    sessionStorage.setItem(HANDOFF, JSON.stringify({ at: Date.now() - 120_000, request: 'x' }));
    render(
      <UiProvider locale="he">
        <AgentChat mode="page" invitationId={EVENT} />
      </UiProvider>,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('agent-starters')).toBeTruthy();
  });

  it('a starter is sent as the host’s message; a new event moves the studio to its own', async () => {
    nav.path = '/app/agent';
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { type: 'thread', threadId: THREAD, invitationId: null },
        { type: 'changed', what: 'events' },
        { type: 'open', href: STUDIO, request: '' },
        { type: 'text', text: 'יצרתי.' },
        { type: 'done' },
      ]),
    );
    render(
      <UiProvider locale="he">
        <AgentChat mode="page" invitationId={null} />
      </UiProvider>,
    );
    await act(async () => fireEvent.click(screen.getByText('הזמנה לחתונה')));
    await screen.findByText('יצרתי.');
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body))).toMatchObject({
      text: 'הזמנה לחתונה',
      invitationId: null,
      surface: 'studio',
    });
    await waitFor(() => expect(push).toHaveBeenCalledWith(STUDIO));
    // nothing to send on: the conversation goes on there by itself
    expect(sessionStorage.getItem(HANDOFF)).toBeNull();
  });

  it('designs show as posters; a tap sends the pick', { timeout: 30_000 }, async () => {
    nav.path = STUDIO;
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { type: 'thread', threadId: THREAD, invitationId: EVENT },
        {
          type: 'card',
          card: {
            title: 'עיצובים אחרים להזמנה',
            choices: [
              { label: 'ניירת זהב', reply: 'העיצוב "ניירת זהב" (papercut-gold)', template: 'papercut-gold' },
              {
                label: 'חוף קיסריה',
                reply: 'העיצוב "חוף קיסריה" (caesarea-shore)',
                template: 'caesarea-shore',
              },
            ],
          },
        },
        { type: 'done' },
      ]),
    );
    render(
      <UiProvider locale="he">
        <AgentChat mode="page" invitationId={EVENT} />
      </UiProvider>,
    );
    await act(async () => fireEvent.click(screen.getByText('תראה לי עיצובים אחרים להזמנה')));
    // the posters' code loads as the card shows (the templates' registry: slow in a test)
    const posters = await screen.findByTestId('agent-posters', {}, { timeout: 15_000 });
    expect(posters.querySelectorAll('button')).toHaveLength(2);
    fetchMock.mockResolvedValueOnce(ndjson([{ type: 'done' }]));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'חוף קיסריה' })));
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1].body))).toMatchObject({
      text: 'העיצוב "חוף קיסריה" (caesarea-shore)',
    });
  });
});
