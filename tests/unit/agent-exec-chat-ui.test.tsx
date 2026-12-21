// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChat, OPEN_AGENT } from '@/features/agent-exec/client/AgentChat.client';
import { AskAgent } from '@/features/agent/ui/AskAgent';
import { openAgent } from '@/features/agent-exec/client/events';
import { tableOf } from '@/features/agent-exec/client/table';
import type { AgentEvent } from '@/features/agent-exec/types';
import { UiProvider } from '@/lib/i18n/provider';

// The agent chat panel: the host's message goes to /api/agent-exec/turn, the NDJSON events become text,
// cards and proposals; confirming a proposal posts to /api/agent-exec/actions/:id and the assistant goes on.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  usePathname: () => '/app/invitations/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/guests',
  useRouter: () => ({ refresh }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const ndjson = (events: AgentEvent[]) =>
  new Response(events.map((e) => JSON.stringify(e)).join('\n') + '\n', {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson' },
  });

const THREAD = '33333333-3333-4333-8333-333333333333';
const ACTION = '44444444-4444-4444-8444-444444444444';
const EVENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('AgentChat', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    sessionStorage.clear();
    fetchMock.mockReset();
    refresh.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    Element.prototype.scrollTo = () => undefined;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const mount = () =>
    render(
      <UiProvider locale="he">
        <AgentChat />
      </UiProvider>,
    );

  it('sends the message with the event in view, and shows the answer and a proposal', async () => {
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { type: 'thread', threadId: THREAD, invitationId: null },
        { type: 'tool', name: 'list_guests', label: 'בודק את רשימת האורחים' },
        {
          type: 'text',
          text: 'מצאתי 40 אורחים שעוד לא קיבלו. אפשר [לראות אותם](/app/invitations/x/guests).',
        },
        {
          type: 'proposal',
          proposal: {
            actionId: ACTION,
            risk: 'R3',
            tool: 'send_invitations',
            card: { title: 'שליחת ההזמנה ב־WhatsApp', lines: [{ label: 'נמענים', value: '40' }] },
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        },
        { type: 'done' },
      ]),
    );
    mount();
    fireEvent.click(screen.getByTestId('agent-launcher'));
    fireEvent.change(screen.getByTestId('agent-input'), { target: { value: 'תשלח הזמנה לכל מי שלא קיבל' } });
    fireEvent.keyDown(screen.getByTestId('agent-input'), { key: 'Enter' });

    await screen.findByText('שליחת ההזמנה ב־WhatsApp');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/agent-exec/turn');
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      text: 'תשלח הזמנה לכל מי שלא קיבל',
      invitationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      threadId: null,
    });
    expect(screen.getByText('לראות אותם').getAttribute('href')).toBe('/app/invitations/x/guests');
    expect(screen.getByText('40')).toBeTruthy();

    // confirm → the action route, then the assistant continues the same thread
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          status: 'done',
          card: { title: 'נשלח ל־40 אורחים' },
          changed: ['guests'],
        }),
        {
          status: 200,
        },
      ),
    );
    fetchMock.mockResolvedValueOnce(ndjson([{ type: 'text', text: 'שלחתי.' }, { type: 'done' }]));
    await act(async () => {
      fireEvent.click(screen.getByTestId('agent-confirm'));
    });
    await screen.findByText('שלחתי.');
    expect(fetchMock.mock.calls[1]![0]).toBe(`/api/agent-exec/actions/${ACTION}`);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toEqual({ op: 'confirm' });
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body as string)).toEqual({
      threadId: THREAD,
      continue: true,
      surface: 'bubble',
    });
    expect(screen.getByText('נשלח ל־40 אורחים')).toBeTruthy();
    expect(refresh).toHaveBeenCalled();
    expect(screen.queryByTestId('agent-confirm')).toBeNull();
  });

  it('continues by itself when a turn stops at its time budget', async () => {
    fetchMock
      .mockResolvedValueOnce(
        ndjson([{ type: 'thread', threadId: THREAD, invitationId: null }, { type: 'continue' }]),
      )
      .mockResolvedValueOnce(ndjson([{ type: 'text', text: 'סיימתי לסדר.' }, { type: 'done' }]));
    mount();
    fireEvent.click(screen.getByTestId('agent-launcher'));
    fireEvent.change(screen.getByTestId('agent-input'), { target: { value: 'תסדר שולחנות' } });
    fireEvent.keyDown(screen.getByTestId('agent-input'), { key: 'Enter' });
    await screen.findByText('סיימתי לסדר.');
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toEqual({
      threadId: THREAD,
      continue: true,
      surface: 'bubble',
    });
  });

  it('options on a card: a tap sends its reply as the host’s message, and the others go off', async () => {
    fetchMock
      .mockResolvedValueOnce(
        ndjson([
          { type: 'thread', threadId: THREAD, invitationId: null },
          {
            type: 'card',
            card: {
              title: 'איזה רקע?',
              choices: [
                { label: 'ורוד עתיק', reply: 'רקע ורוד עתיק #E8C4C0', swatches: ['#E8C4C0'] },
                { label: 'זית', reply: 'רקע זית #708238', swatches: ['#708238'] },
              ],
            },
          },
          { type: 'done' },
        ]),
      )
      .mockResolvedValueOnce(
        ndjson([
          { type: 'text', text: 'צבעתי את האזור בוורוד עתיק.' },
          { type: 'card', card: { title: 'צבעי האזור עודכנו', swatches: ['#E8C4C0', '#F5EAE7'] } },
          { type: 'done' },
        ]),
      );
    mount();
    fireEvent.click(screen.getByTestId('agent-launcher'));
    fireEvent.change(screen.getByTestId('agent-input'), { target: { value: 'תציע רקע לאזור' } });
    fireEvent.keyDown(screen.getByTestId('agent-input'), { key: 'Enter' });
    const pink = await screen.findByRole('button', { name: /ורוד עתיק/ });
    await act(async () => fireEvent.click(pink));
    await screen.findByText('צבעתי את האזור בוורוד עתיק.');
    const body = JSON.parse(String(fetchMock.mock.calls[1]![1].body)) as { text: string; threadId: string };
    expect(body.text).toBe('רקע ורוד עתיק #E8C4C0');
    expect(body.threadId).toBe(THREAD);
    // the host's bubble shows the button's words; the agent got the exact reply
    // (the reply shows only under its button on the card, never as the host's bubble)
    const replies = screen.getAllByText('רקע ורוד עתיק #E8C4C0');
    expect(replies).toHaveLength(1);
    expect(replies[0]!.getAttribute('data-testid')).toBe('agent-choice-reply');
    expect(screen.getAllByText('ורוד עתיק').length).toBeGreaterThan(1);
    expect((screen.getByRole('button', { name: /זית/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('opens by itself from a link with ?chat=open, and drops the parameter', () => {
    window.history.replaceState(null, '', '/app/invitations?chat=open');
    mount();
    expect(screen.getByTestId('agent-launcher').getAttribute('aria-expanded')).toBe('true');
    expect(window.location.search).toBe('');
  });

  it('the event home’s question box opens the chat here and sends the question', async () => {
    window.history.replaceState(null, '', `/app/invitations/${EVENT}`);
    fetchMock.mockResolvedValueOnce(
      ndjson([
        { type: 'thread', threadId: THREAD, invitationId: EVENT },
        { type: 'text', text: 'בטח.' },
        { type: 'done' },
      ]),
    );
    render(
      <UiProvider locale="he">
        <AskAgent />
        <AgentChat />
      </UiProvider>,
    );
    fireEvent.change(screen.getByTestId('ask-agent-input'), { target: { value: 'תצבע את הלו״ז בוורוד' } });
    await act(async () => fireEvent.click(screen.getByTestId('ask-agent-send')));
    await screen.findByText('בטח.');
    expect(screen.getByTestId('agent-launcher').getAttribute('aria-expanded')).toBe('true');
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1].body)) as {
      text: string;
      invitationId: string;
    };
    expect(body.text).toBe('תצבע את הלו״ז בוורוד');
    expect(body.invitationId).toBe(EVENT);
  });

  it('the open event without words only opens the chat', () => {
    mount();
    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_AGENT, { detail: null }));
    });
    expect(screen.getByTestId('agent-launcher').getAttribute('aria-expanded')).toBe('true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a menu button opens it in place: the focus goes in, Escape closes it and the button gets it back', () => {
    mount();
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    act(() => openAgent());
    const chat = screen.getByTestId('agent-chat');
    expect(document.activeElement).toBe(chat);
    act(() => {
      fireEvent.keyDown(chat, { key: 'Escape' });
    });
    expect(screen.queryByTestId('agent-chat')).toBeNull();
    expect(document.activeElement).toBe(button);
    button.remove();
  });

  it('a tap before the chat listens is kept, and opens it with the words in the box when it starts', () => {
    openAgent('תוסיף את דנה');
    expect(fetchMock).not.toHaveBeenCalled();
    mount();
    expect(screen.getByTestId('agent-chat')).toBeTruthy();
    expect((screen.getByTestId('agent-input') as HTMLTextAreaElement).value).toBe('תוסיף את דנה');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('badook:agent-exec:open')).toBeNull();
  });

  it('shows a plain error when the server refuses', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    mount();
    fireEvent.click(screen.getByTestId('agent-launcher'));
    fireEvent.change(screen.getByTestId('agent-input'), { target: { value: 'היי' } });
    fireEvent.keyDown(screen.getByTestId('agent-input'), { key: 'Enter' });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('מספר הבקשות'));
  });
});

describe('attached tables', () => {
  it('the first non-empty row is the header; empty rows go; short rows are padded', () => {
    expect(
      tableOf([[null, null], ['שם', 'טלפון', null], ['דנה', '0501234567'], [null, ''], ['יואב']]),
    ).toEqual({
      headers: ['שם', 'טלפון', 'עמודה 3'],
      rows: [
        ['דנה', '0501234567', ''],
        ['יואב', '', ''],
      ],
    });
  });
});
