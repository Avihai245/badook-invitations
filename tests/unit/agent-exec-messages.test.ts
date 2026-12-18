import { beforeEach, describe, expect, it, vi } from 'vitest';

// The agent's messages tools (features/agent-exec/tools/messages.ts): thin wrappers over the WhatsApp
// hub, the invitation's send, and the scheduled sends. Each has its fixed risk; R2/R3 previews read
// only (nothing is sent, saved or scheduled); run passes the session's userId and exactly the body
// the screens send; the host API's codes come back as tool errors.

vi.mock('server-only', () => ({}));

const wa = vi.hoisted(() => ({ sendInvitations: vi.fn(), continueSending: vi.fn() }));
const hub = vi.hoisted(() => ({
  hubState: vi.fn(),
  loadHub: vi.fn(),
  saveSchedule: vi.fn(),
  sendMessages: vi.fn(),
  continueMessages: vi.fn(),
  cancelScheduledSend: vi.fn(),
}));
const guests = vi.hoisted(() => ({ loadGuestsPage: vi.fn() }));
const sched = vi.hoisted(() => ({ getSchedule: vi.fn(), setSchedule: vi.fn(), cancelSchedule: vi.fn() }));
const runners = vi.hoisted(() => ({
  gallery_link: { state: vi.fn(), send: vi.fn() },
  album_thanks: { state: vi.fn(), send: vi.fn() },
}));
const nudge = vi.hoisted(() => ({ nudgeAfter: vi.fn() }));

vi.mock('@/features/whatsapp/api', () => wa);
vi.mock('@/features/whatsapp/hub', () => hub);
vi.mock('@/features/invitations/server/guests', () => guests);
vi.mock('@/features/scheduler/server/api', () => sched);
vi.mock('@/features/scheduler/server/deps', () => ({
  scheduleDeps: () => ({ marker: 'scheduleDeps' }),
  scheduleRunDeps: () => ({ runners }),
}));
vi.mock('@/features/admin/server/nudge', () => nudge);
vi.mock('@/lib/env', () => ({ serverEnv: () => ({ INVITES_USD_TO_ILS: 3.7 }) }));

import { messageTools } from '@/features/agent-exec/tools/messages';
import { inputSchemaOf, type ToolContext, type ToolDef } from '@/features/agent-exec/server/registry';
import type { Card } from '@/features/agent-exec/types';
import type { HostDeps } from '@/features/invitations/server/host-api';
import type { GuestRecord, GuestsPageData } from '@/features/invitations/server/guests';
import type { HubData, StoredStage } from '@/features/whatsapp/hub';

const USER = '00000000-0000-4000-8000-000000000001';
const INV = '11111111-1111-4111-8111-111111111111';
const G1 = '22222222-2222-4222-8222-222222222221';
const G2 = '22222222-2222-4222-8222-222222222222';
const G3 = '22222222-2222-4222-8222-222222222223';
const G4 = '22222222-2222-4222-8222-222222222224';
const G5 = '22222222-2222-4222-8222-222222222225';
const NOW = Date.parse('2027-01-01T10:00:00Z');

const guest = (over: Partial<GuestRecord> = {}): GuestRecord => ({
  id: G1,
  name: 'דנה כהן',
  phone: '+972501234567',
  email: null,
  partySize: 2,
  group: 'משפחה',
  language: null,
  token: 'tok_tok_tok_tok_tok',
  sendStatus: 'none',
  sendChannel: null,
  sentAt: null,
  sendError: null,
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  createdAt: '2026-01-01T00:00:00Z',
  optedOut: false,
  retryAt: null,
  response: null,
  ...over,
});

const LIST: GuestRecord[] = [
  // not sent, reachable
  guest(),
  // got it, no answer
  guest({
    id: G2,
    name: 'יוסי לוי',
    phone: '+972521111111',
    group: 'חברים',
    sendStatus: 'delivered',
    sendChannel: 'whatsapp',
  }),
  // a landline: never reached
  guest({ id: G3, name: 'רוני', phone: '+97231234567', group: 'חברים' }),
  // answered yes
  guest({
    id: G4,
    name: 'מיכל',
    phone: '+972531111111',
    sendStatus: 'read',
    response: { id: 'r1', attending: true, adults: 2, children: 0, source: 'guest', updatedAt: '' },
  }),
  // opted out
  guest({ id: G5, name: 'אבי', phone: '+972541111111', optedOut: true }),
];

const page = (over: Partial<GuestsPageData> = {}): GuestsPageData =>
  ({
    id: INV,
    slug: 'noa-itay',
    published: true,
    locale: 'he',
    locales: ['he', 'en'],
    guests: LIST,
    credits: 100,
    unlimited: false,
    whatsapp: {
      configured: true,
      priceIls: 0.5,
      priceUsd: 0.12,
      langs: [{ locale: 'he', code: 'he' }],
      values: {},
    },
    ...over,
  }) as GuestsPageData;

const VALUES = {
  he: {
    hosts: 'נועה ואיתי',
    event: 'לחתונה',
    date: 'יום חמישי, 17 ביוני 2027',
    when: 'יום חמישי · 19:30',
    phrase: 'בחתונה שלנו',
    // as the hub gives it: the invitation's address after "/i/"
    link: 'noa-itay',
  },
};

const stage = (over: Partial<StoredStage> = {}): StoredStage => ({
  id: 's1',
  key: 'invitation',
  kind: 'invitation',
  message: 'invitation',
  audience: 'not_received',
  label: null,
  sendAt: '2027-02-01T09:00:00Z',
  enabled: true,
  status: 'scheduled',
  ranAt: null,
  outcome: null,
  stats: {},
  ...over,
});

const hubData = (over: Partial<HubData> = {}): HubData => ({
  schedule: { preset: 'basic', status: 'draft', consentAt: null, activatedAt: null, updatedAt: '' },
  stages: [
    stage(),
    stage({
      id: 's2',
      key: 'event_reminder',
      kind: 'event_reminder',
      message: 'event_reminder',
      audience: 'attending',
      sendAt: '2027-06-16T08:00:00Z',
    }),
  ],
  history: [
    {
      id: 'h1',
      kind: 'invitation',
      guestId: G2,
      name: 'יוסי לוי',
      status: 'delivered',
      error: null,
      at: '',
      stageId: null,
    },
    {
      id: 'h2',
      kind: 'invitation',
      guestId: G4,
      name: 'מיכל',
      status: 'read',
      error: null,
      at: '',
      stageId: null,
    },
  ],
  replies: [],
  maybe: [],
  rsvpButtons: [],
  scheduledSends: [],
  picture: null,
  slug: 'noa-itay',
  approved: ['invitation', 'reminder', 'event_reminder', 'event_update', 'thanks', 'album'],
  album: true,
  albumFeature: true,
  checkins: false,
  values: VALUES,
  timeZone: 'Asia/Jerusalem',
  eventDate: '2027-06-17',
  startTime: '19:30',
  rsvpDeadline: null,
  eventStart: Date.parse('2027-06-17T16:30:00Z'),
  eventEnd: Date.parse('2027-06-17T22:00:00Z'),
  plan: 'pro',
  admin: false,
  ...over,
});

const ok = (body: Record<string, unknown>) => ({ status: 200, body: { ok: true, ...body } });
const fail = (status: number, code: string, extra: Record<string, unknown> = {}) => ({
  status,
  body: { ok: false, code, ...extra },
});

const ctx: ToolContext = {
  userId: USER,
  email: 'host@example.com',
  actingAs: false,
  deps: {} as HostDeps,
  base: 'https://example.com',
  invitationId: INV,
  now: () => NOW,
  upload: async () => null,
};

const tool = (name: string): ToolDef => {
  const t = messageTools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
/** The tool's input as the turn hands it over: parsed by its schema. */
const parse = (name: string, raw: unknown) => tool(name).input.parse(raw);
const preview = async (name: string, raw: unknown) => tool(name).preview!(ctx, parse(name, raw));
const run = async (name: string, raw: unknown) => tool(name).run(ctx, parse(name, raw));

const WRITES = [
  wa.sendInvitations,
  wa.continueSending,
  hub.saveSchedule,
  hub.sendMessages,
  hub.continueMessages,
  hub.cancelScheduledSend,
  sched.setSchedule,
  sched.cancelSchedule,
  runners.gallery_link.send,
  runners.album_thanks.send,
];
const expectNoWrites = () => {
  for (const f of WRITES) expect(f).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  guests.loadGuestsPage.mockResolvedValue(page());
  hub.loadHub.mockResolvedValue(hubData());
  hub.hubState.mockResolvedValue(ok({ hub: hubData() }));
  sched.getSchedule.mockResolvedValue(
    ok({ timeZone: 'Asia/Jerusalem', sends: [], ready: { gallery_link: true, album_thanks: true } }),
  );
});

describe('the catalogue', () => {
  it('has each tool at its risk, on the event, in the messages group', () => {
    expect(Object.fromEntries(messageTools.map((t) => [t.name, t.risk]))).toEqual({
      get_messaging_state: 'R0',
      preview_message_text: 'R0',
      send_invitations: 'R3',
      send_message: 'R3',
      schedule_message: 'R3',
      cancel_scheduled_message: 'R1',
      continue_sending: 'R1',
      save_message_schedule: 'R2',
      activate_message_schedule: 'R3',
      pause_message_schedule: 'R1',
      cancel_message_schedule: 'R2',
      schedule_gallery_link: 'R3',
      schedule_album_thanks: 'R3',
      cancel_scheduled_send: 'R1',
    });
    for (const t of messageTools) {
      expect(t.group).toBe('messages');
      expect(t.event).toBe(true);
      if (t.risk === 'R2' || t.risk === 'R3') expect(t.preview, t.name).toBeTypeOf('function');
      // every schema converts to the Messages API's JSON Schema, with invitationId and no userId
      const schema = inputSchemaOf(t);
      expect((schema.properties as Record<string, unknown>).invitationId, t.name).toBeDefined();
      expect((schema.properties as Record<string, unknown>).userId, t.name).toBeUndefined();
    }
  });

  it('says R3 tools only propose', () => {
    for (const t of messageTools.filter((x) => x.risk === 'R3')) expect(t.description).toMatch(/PROPOSE/);
  });

  it('refuses bad input at the schema', () => {
    const bad: Array<[string, unknown]> = [
      ['send_invitations', { invitationId: INV, audience: 'everyone' }],
      ['send_invitations', { invitationId: 'nope', audience: 'all' }],
      ['send_invitations', { invitationId: INV, audience: 'all', userId: USER }],
      ['send_invitations', { invitationId: INV, audience: 'all', consent: true }],
      ['send_invitations', { invitationId: INV, audience: 'guests', guestIds: ['x'] }],
      ['send_message', { invitationId: INV, kind: 'invitation' }],
      ['send_message', { invitationId: INV, kind: 'thanks', audience: 'arrived' }],
      ['continue_sending', { invitationId: INV, pipeline: 'gallery' }],
      ['save_message_schedule', { invitationId: INV, preset: 'gold' }],
      [
        'save_message_schedule',
        {
          invitationId: INV,
          stages: [
            {
              key: 'followup9',
              kind: 'followup',
              message: 'reminder',
              audience: 'unanswered',
              date: '2027-02-01',
              time: '11:00',
              enabled: true,
            },
          ],
        },
      ],
      ['activate_message_schedule', { invitationId: INV, consent: true }],
      ['schedule_gallery_link', { invitationId: INV, date: '1.2.2027', time: '11:00' }],
      ['schedule_album_thanks', { invitationId: INV, date: '2027-02-01', time: '25:00' }],
      ['cancel_scheduled_send', { invitationId: INV, kind: 'invitation' }],
      ['schedule_message', { invitationId: INV, kind: 'reminder', date: '2027-02-01' }],
      ['schedule_message', { invitationId: INV, kind: 'gallery_link', date: '2027-02-01', time: '11:00' }],
      ['cancel_scheduled_message', { invitationId: INV, sendId: 'x' }],
      ['preview_message_text', { invitationId: INV, kind: 'reminder', locale: 'de' }],
    ];
    for (const [name, raw] of bad)
      expect(tool(name).input.safeParse(raw).success, `${name} ${JSON.stringify(raw)}`).toBe(false);
  });
});

describe('get_messaging_state', () => {
  it('summarizes the hub, the guest list and the dated sends', async () => {
    const out = await run('get_messaging_state', { invitationId: INV });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const data = out.data as {
      whatsapp: unknown;
      invitation: { reach: unknown };
      sequence: unknown;
      stages: unknown[];
      recentMessages: { byKind: unknown };
      datedSends: unknown;
    };
    expect(hub.hubState).toHaveBeenCalledWith(USER, INV);
    expect(sched.getSchedule).toHaveBeenCalledWith(USER, INV, { marker: 'scheduleDeps' });
    expect(data.whatsapp).toMatchObject({ configured: true, priceIls: 0.5, credits: 100, published: true });
    expect(data.invitation).toMatchObject({ guests: 5, sent: 2, notSent: 3 });
    expect(data.invitation.reach).toEqual({ ok: 3, noPhone: 0, landline: 1, optedOut: 1 });
    expect(data.sequence).toEqual({
      preset: 'basic',
      status: 'draft',
      consentGiven: false,
      activatedAt: null,
    });
    expect(data.stages[0]).toMatchObject({
      key: 'invitation',
      date: '2027-02-01',
      time: '11:00',
      status: 'scheduled',
    });
    expect(data.recentMessages.byKind).toEqual({ invitation: { delivered: 1, read: 1 } });
    expect(data.datedSends).toEqual([]);
    // no guest names in what the model reads
    expect(JSON.stringify(data)).not.toContain('יוסי');
    expectNoWrites();
  });

  it("maps the hub's 404", async () => {
    hub.hubState.mockResolvedValue(fail(404, 'not_found'));
    const out = await run('get_messaging_state', { invitationId: INV });
    expect(out).toMatchObject({ ok: false, error: 'not_found' });
  });
});

describe('preview_message_text', () => {
  it("fills the template with the event's values", async () => {
    const out = await run('preview_message_text', { invitationId: INV, kind: 'reminder', guestName: 'שירה' });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const data = out.data as { body: string; locale: string; approved: boolean };
    expect(data.locale).toBe('he');
    expect(data.approved).toBe(true);
    expect(data.body).toContain('שירה');
    expect(data.body).toContain('נועה ואיתי');
  });

  it('shows the words the guests get: the first template while it is the one set, the new one with its buttons after', async () => {
    const { LEGACY_TEXT, TEMPLATE_TEXT } = await import('@/features/whatsapp/template-text');
    const firstLine = (s: string) => s.split('\n')[0]!.replace('{{1}}', 'שירה');
    const preview = async () => {
      const out = await run('preview_message_text', {
        invitationId: INV,
        kind: 'invitation',
        guestName: 'שירה',
      });
      expect(out.ok).toBe(true);
      return out.ok ? (out.data as { body: string; button: string | null; replies?: string[] }) : null;
    };

    // the first template (badook_invitation): its words and its link button, no answer buttons
    const first = await preview();
    expect(first!.body.startsWith(firstLine(LEGACY_TEXT.invitation.he!.body))).toBe(true);
    expect(first!.body).not.toContain('הנכם מוזמנים');
    expect(first!.button).toBe(LEGACY_TEXT.invitation.he!.button);
    expect(first!.replies).toBeUndefined();

    // the template with the answer buttons set (badook_invitation_v2): its words, the guest's link in
    // the text, the three answers and no link button
    hub.loadHub.mockResolvedValue(hubData({ rsvpButtons: ['invitation'] }));
    const v2 = await preview();
    expect(v2!.body.startsWith(firstLine(TEMPLATE_TEXT.he.body))).toBe(true);
    expect(v2!.body).toContain('https://rsvp.badooks.com/i/noa-itay');
    expect(v2!.button).toBeNull();
    expect(v2!.replies).toEqual(TEMPLATE_TEXT.he.replies);
  });

  it('previews the gallery link', async () => {
    const out = await run('preview_message_text', { invitationId: INV, kind: 'gallery_link' });
    expect(out.ok && (out.data as { body: string }).body).toContain('נועה ואיתי');
  });
});

describe('send_invitations', () => {
  it('previews who gets it, who is skipped, the cost and the text — and sends nothing', async () => {
    const card = (await preview('send_invitations', { invitationId: INV, audience: 'unsent' })) as Card;
    expect(card.title).toContain('ל־1 מוזמנים');
    const lines = Object.fromEntries((card.lines ?? []).map((l) => [l.label, l.value]));
    // unsent: דנה, רוני (landline), אבי (opted out) → only דנה
    expect(lines['נמענים']).toMatch(/^1 /);
    expect(lines['לא יקבלו']).toContain('טלפון קווי: 1');
    expect(lines['לא יקבלו']).toContain('ביקשו לא לקבל הודעות: 1');
    expect(lines['עלות']).toContain('1 ×');
    expect(lines['נוסח']).toContain('דנה כהן');
    expect(lines['הסכמה']).toBeDefined();
    expect(card.items).toEqual(['דנה כהן']);
    expectNoWrites();
  });

  it('runs with the session user and exactly the dialog body', async () => {
    wa.sendInvitations.mockResolvedValue(
      ok({ queued: 2, balance: 98, sent: 2, failed: 0, retried: 0, pending: 0, waiting: 0 }),
    );
    const out = await run('send_invitations', { invitationId: INV, audience: 'all', resend: true });
    // all, with resend: דנה, יוסי, מיכל (reachable)
    expect(wa.sendInvitations).toHaveBeenCalledWith(USER, INV, {
      guestIds: [G1, G2, G4],
      consent: true,
      resend: true,
    });
    expect(nudge.nudgeAfter).toHaveBeenCalledWith('message');
    expect(out).toMatchObject({ ok: true, changed: ['messages', 'guests'] });
    if (out.ok) expect(out.data).toMatchObject({ queued: 2, sent: 2, pending: 0, balance: 98 });
  });

  it('points at continue_sending when some remain', async () => {
    wa.sendInvitations.mockResolvedValue(
      ok({ queued: 40, balance: 60, sent: 25, failed: 0, pending: 15, waiting: 0 }),
    );
    const out = await run('send_invitations', { invitationId: INV, audience: 'unsent' });
    expect(out.ok && (out.data as { next?: string }).next).toMatch(/continue_sending.*invitations/);
  });

  it('chooses guests by id or group', async () => {
    wa.sendInvitations.mockResolvedValue(ok({ queued: 1, sent: 1, failed: 0, pending: 0, waiting: 0 }));
    await run('send_invitations', { invitationId: INV, audience: 'group', group: ' חברים ' });
    // חברים: יוסי (already has it), רוני (landline) → nobody to send
    expect(wa.sendInvitations).not.toHaveBeenCalled();
    await run('send_invitations', { invitationId: INV, audience: 'guests', guestIds: [G1, G3] });
    expect(wa.sendInvitations).toHaveBeenCalledWith(USER, INV, {
      guestIds: [G1],
      consent: true,
      resend: false,
    });
  });

  it('refuses a missing or foreign audience before sending', async () => {
    expect(await preview('send_invitations', { invitationId: INV, audience: 'guests' })).toMatchObject({
      error: 'invalid',
    });
    expect(
      await preview('send_invitations', {
        invitationId: INV,
        audience: 'guests',
        guestIds: ['99999999-9999-4999-8999-999999999999'],
      }),
    ).toMatchObject({ error: 'unknown_guests' });
    expect(
      await preview('send_invitations', { invitationId: INV, audience: 'group', group: 'אין' }),
    ).toMatchObject({
      error: 'empty_group',
    });
    guests.loadGuestsPage.mockResolvedValue(null);
    expect(await preview('send_invitations', { invitationId: INV, audience: 'all' })).toMatchObject({
      error: 'not_found',
    });
    expect(await run('send_invitations', { invitationId: INV, audience: 'all' })).toMatchObject({
      ok: false,
      error: 'not_found',
    });
    expectNoWrites();
  });

  it('warns ahead: not published, not configured, not enough credits', async () => {
    guests.loadGuestsPage.mockResolvedValue(page({ published: false }));
    expect(await preview('send_invitations', { invitationId: INV, audience: 'unsent' })).toMatchObject({
      error: 'not_published',
    });
    guests.loadGuestsPage.mockResolvedValue(page({ credits: 0 }));
    expect(await preview('send_invitations', { invitationId: INV, audience: 'unsent' })).toMatchObject({
      error: 'credits',
    });
    guests.loadGuestsPage.mockResolvedValue(page({ credits: 0, unlimited: true }));
    expect(await preview('send_invitations', { invitationId: INV, audience: 'unsent' })).toHaveProperty(
      'title',
    );
  });

  it("maps the API's errors", async () => {
    wa.sendInvitations.mockResolvedValue(fail(402, 'credits', { needed: 1, balance: 0 }));
    const out = await run('send_invitations', { invitationId: INV, audience: 'unsent' });
    expect(out).toMatchObject({ ok: false, error: 'credits', details: { needed: 1, balance: 0 } });
    expect(nudge.nudgeAfter).not.toHaveBeenCalled();
  });
});

describe('send_message', () => {
  it("defaults to the message's audience and skips who can't get it", async () => {
    const card = (await preview('send_message', { invitationId: INV, kind: 'reminder' })) as Card;
    // unanswered now: יוסי only (דנה hasn't got the invitation; מיכל answered)
    expect(card.items).toEqual(['יוסי לוי']);
    expect(card.title).toContain('תזכורת לאישור הגעה');
    expectNoWrites();

    hub.sendMessages.mockResolvedValue(
      ok({ queued: 1, balance: 99, sent: 1, failed: 0, pending: 0, waiting: 0 }),
    );
    const out = await run('send_message', { invitationId: INV, kind: 'reminder' });
    expect(hub.sendMessages).toHaveBeenCalledWith(USER, INV, {
      kind: 'reminder',
      guestIds: [G2],
      consent: true,
    });
    expect(out).toMatchObject({ ok: true, changed: ['messages', 'guests'] });
  });

  it('a reminder to chosen guests leaves out who already answered', async () => {
    hub.sendMessages.mockResolvedValue(ok({ queued: 2, sent: 2, failed: 0, pending: 0, waiting: 0 }));
    await run('send_message', {
      invitationId: INV,
      kind: 'reminder',
      audience: 'guests',
      guestIds: [G1, G2, G4],
    });
    expect(hub.sendMessages).toHaveBeenCalledWith(USER, INV, {
      kind: 'reminder',
      guestIds: [G1, G2],
      consent: true,
    });
  });

  it('refuses the album when it is off and a template not approved', async () => {
    hub.loadHub.mockResolvedValue(hubData({ album: false }));
    expect(await preview('send_message', { invitationId: INV, kind: 'album' })).toMatchObject({
      error: 'feature_off',
    });
    hub.loadHub.mockResolvedValue(hubData({ approved: ['invitation'] }));
    expect(await preview('send_message', { invitationId: INV, kind: 'thanks' })).toMatchObject({
      error: 'template',
    });
    expectNoWrites();
  });

  it("maps the API's errors", async () => {
    hub.sendMessages.mockResolvedValue(fail(503, 'template'));
    expect(
      await run('send_message', { invitationId: INV, kind: 'thanks', audience: 'attending' }),
    ).toMatchObject({
      ok: false,
      error: 'template',
    });
  });
});

describe('schedule_message', () => {
  const SEND = '99999999-9999-4999-8999-999999999999';
  it('previews the time, the recipients and the text — and schedules nothing', async () => {
    const card = (await preview('schedule_message', {
      invitationId: INV,
      kind: 'reminder',
      date: '2027-02-01',
      time: '11:00',
    })) as Card;
    expect(card.title).toContain('תזכורת לאישור הגעה');
    expect(card.items).toEqual(['יוסי לוי']);
    expect(card.lines?.[0]).toMatchObject({ label: 'מתי', value: expect.stringContaining('11:00') });
    expectNoWrites();
  });

  it("sends the moment on the event's clock through sendMessages, with an undo", async () => {
    hub.sendMessages.mockResolvedValue(ok({ scheduled: true, id: SEND, guests: 1, scheduledSends: [] }));
    const out = await run('schedule_message', {
      invitationId: INV,
      kind: 'reminder',
      date: '2027-02-01',
      time: '11:00',
    });
    // 11:00 in Jerusalem in winter is 09:00 UTC
    expect(hub.sendMessages).toHaveBeenCalledWith(USER, INV, {
      kind: 'reminder',
      guestIds: [G2],
      consent: true,
      at: '2027-02-01T09:00:00.000Z',
    });
    expect(out).toMatchObject({
      ok: true,
      data: { scheduled: true, sendId: SEND, guests: 1 },
      undo: { tool: 'cancel_scheduled_message', input: { invitationId: INV, sendId: SEND } },
      changed: ['messages'],
    });
  });

  it('the invitation goes to who has not got it, and only invitation audiences', async () => {
    hub.sendMessages.mockResolvedValue(ok({ scheduled: true, id: SEND, guests: 1 }));
    await run('schedule_message', {
      invitationId: INV,
      kind: 'invitation',
      date: '2027-02-01',
      time: '11:00',
    });
    const body = hub.sendMessages.mock.calls[0]?.[2] as { kind: string; guestIds: string[] };
    expect(body.kind).toBe('invitation');
    expect(body.guestIds.length).toBeGreaterThan(0);
    expect(
      await preview('schedule_message', {
        invitationId: INV,
        kind: 'invitation',
        audience: 'attending',
        date: '2027-02-01',
        time: '11:00',
      }),
    ).toMatchObject({ error: 'audience' });
  });

  it('refuses a past moment, an unpublished invitation and a template not approved', async () => {
    expect(
      await preview('schedule_message', {
        invitationId: INV,
        kind: 'thanks',
        date: '2020-01-01',
        time: '11:00',
      }),
    ).toMatchObject({ error: 'past' });
    guests.loadGuestsPage.mockResolvedValue(page({ published: false }));
    expect(
      await preview('schedule_message', {
        invitationId: INV,
        kind: 'thanks',
        date: '2027-02-01',
        time: '11:00',
      }),
    ).toMatchObject({ error: 'not_published' });
    guests.loadGuestsPage.mockResolvedValue(page());
    hub.loadHub.mockResolvedValue(hubData({ approved: ['invitation'] }));
    expect(
      await preview('schedule_message', {
        invitationId: INV,
        kind: 'thanks',
        date: '2027-02-01',
        time: '11:00',
      }),
    ).toMatchObject({ error: 'template' });
    expectNoWrites();
  });

  it('cancel_scheduled_message takes it back by its id', async () => {
    hub.cancelScheduledSend.mockResolvedValue(ok({ scheduledSends: [] }));
    const out = await run('cancel_scheduled_message', { invitationId: INV, sendId: SEND });
    expect(hub.cancelScheduledSend).toHaveBeenCalledWith(USER, INV, { sendId: SEND });
    expect(out).toMatchObject({ ok: true, changed: ['messages'] });
  });
});

describe('continue_sending', () => {
  it('continues the chosen pipeline only', async () => {
    wa.continueSending.mockResolvedValue(ok({ sent: 25, failed: 0, retried: 0, pending: 5, waiting: 0 }));
    const a = await run('continue_sending', { invitationId: INV, pipeline: 'invitations' });
    expect(wa.continueSending).toHaveBeenCalledWith(USER, INV);
    expect(hub.continueMessages).not.toHaveBeenCalled();
    expect(a.ok && a.data).toMatchObject({ sent: 25, pending: 5 });

    hub.continueMessages.mockResolvedValue(fail(503, 'not_configured'));
    const b = await run('continue_sending', { invitationId: INV, pipeline: 'messages' });
    expect(hub.continueMessages).toHaveBeenCalledWith(USER, INV);
    expect(b).toMatchObject({ ok: false, error: 'not_configured' });
  });
});

const STAGES = [
  {
    key: 'invitation',
    kind: 'invitation',
    message: 'invitation',
    audience: 'not_received',
    date: '2027-02-01',
    time: '11:00',
    enabled: true,
  },
  {
    key: 'event_reminder',
    kind: 'event_reminder',
    message: 'event_reminder',
    audience: 'attending',
    date: '2027-06-16',
    time: '11:00',
    enabled: true,
  },
];

describe('the sequence', () => {
  it('save: previews the stages, then saves without turning on (preset from the stored one)', async () => {
    const card = (await preview('save_message_schedule', { invitationId: INV, stages: STAGES })) as Card;
    expect(card.title).toContain('בסיסי');
    expect(card.items?.[0]).toContain('01.02.2027 11:00');
    expectNoWrites();

    hub.saveSchedule.mockResolvedValue(ok({ hub: hubData() }));
    const out = await run('save_message_schedule', { invitationId: INV, stages: STAGES });
    expect(hub.saveSchedule).toHaveBeenCalledWith(USER, INV, {
      preset: 'basic',
      action: 'save',
      stages: STAGES,
    });
    expect(out).toMatchObject({ ok: true, changed: ['messages'] });
  });

  it('save: at once on a draft, confirmed on a paused or active sequence', async () => {
    const t = tool('save_message_schedule');
    const level = () => t.riskFor!(ctx, parse('save_message_schedule', { invitationId: INV }));
    expect(await level()).toBe('R1');
    hub.loadHub.mockResolvedValue(hubData({ schedule: null }));
    expect(await level()).toBe('R1');
    for (const status of ['paused', 'active'] as const) {
      hub.loadHub.mockResolvedValue(
        hubData({ schedule: { preset: 'basic', status, consentAt: '', activatedAt: '', updatedAt: '' } }),
      );
      expect(await level()).toBe('R3');
    }
  });

  it('save: refuses an active sequence (that goes through activate)', async () => {
    hub.loadHub.mockResolvedValue(
      hubData({
        schedule: { preset: 'basic', status: 'active', consentAt: 'x', activatedAt: 'x', updatedAt: '' },
      }),
    );
    expect(await preview('save_message_schedule', { invitationId: INV })).toMatchObject({ error: 'active' });
    expect(await run('save_message_schedule', { invitationId: INV })).toMatchObject({
      ok: false,
      error: 'active',
    });
    expectNoWrites();
  });

  it('save: needs a preset when nothing is saved yet', async () => {
    hub.loadHub.mockResolvedValue(hubData({ schedule: null, stages: [] }));
    expect(await preview('save_message_schedule', { invitationId: INV })).toMatchObject({ error: 'invalid' });
    hub.saveSchedule.mockResolvedValue(ok({ hub: hubData() }));
    await run('save_message_schedule', { invitationId: INV, preset: 'smart' });
    expect(hub.saveSchedule).toHaveBeenCalledWith(USER, INV, { preset: 'smart', action: 'save' });
  });

  it('activate: previews cost and consent, refuses a sequence with errors, runs with consent', async () => {
    const card = (await preview('activate_message_schedule', { invitationId: INV, stages: STAGES })) as Card;
    const lines = Object.fromEntries((card.lines ?? []).map((l) => [l.label, l.value]));
    expect(lines['הסכמה']).toBeDefined();
    expect(lines['עלות']).toBeDefined();
    expect(lines['שלבים פעילים']).toBe('2');
    expect(lines['נוסח (ההזמנה)']).toContain('נועה ואיתי');

    const past = [{ ...STAGES[0], date: '2026-12-01' }, STAGES[1]];
    expect(await preview('activate_message_schedule', { invitationId: INV, stages: past })).toMatchObject({
      error: 'issues',
      message: expect.stringContaining('invitation: past'),
    });
    expectNoWrites();

    hub.saveSchedule.mockResolvedValue(ok({ hub: hubData() }));
    const out = await run('activate_message_schedule', { invitationId: INV, stages: STAGES });
    expect(hub.saveSchedule).toHaveBeenCalledWith(USER, INV, {
      preset: 'basic',
      action: 'activate',
      stages: STAGES,
      consent: true,
    });
    expect(out).toMatchObject({ ok: true, changed: ['messages'] });
  });

  it("activate: maps the server's 422 issues", async () => {
    hub.saveSchedule.mockResolvedValue(fail(422, 'issues', { issues: [{ level: 'error', code: 'plan' }] }));
    expect(await run('activate_message_schedule', { invitationId: INV })).toMatchObject({
      ok: false,
      error: 'issues',
      details: { issues: [{ level: 'error', code: 'plan' }] },
    });
  });

  it('pause: at once, with the stored preset, no undo', async () => {
    expect(tool('pause_message_schedule').preview).toBeUndefined();
    hub.saveSchedule.mockResolvedValue(fail(409, 'not_active'));
    const out = await run('pause_message_schedule', { invitationId: INV });
    expect(hub.saveSchedule).toHaveBeenCalledWith(USER, INV, { preset: 'basic', action: 'pause' });
    expect(out).toMatchObject({ ok: false, error: 'not_active' });
    hub.saveSchedule.mockResolvedValue(ok({ hub: hubData() }));
    const done = await run('pause_message_schedule', { invitationId: INV });
    expect(done.ok && 'undo' in done ? done.undo : undefined).toBeUndefined();
  });

  it('cancel: lists what will not be sent, then cancels', async () => {
    const card = (await preview('cancel_message_schedule', { invitationId: INV })) as Card;
    expect(card.items).toHaveLength(2);
    expectNoWrites();
    hub.saveSchedule.mockResolvedValue(ok({ hub: hubData() }));
    await run('cancel_message_schedule', { invitationId: INV });
    expect(hub.saveSchedule).toHaveBeenCalledWith(USER, INV, { preset: 'basic', action: 'cancel' });
  });
});

describe('dated sends', () => {
  const ROWS = [
    { guestId: G1, name: 'דנה כהן', reach: 'ok', queued: false, last: null },
    { guestId: G2, name: 'יוסי לוי', reach: 'ok', queued: false, last: { status: 'delivered' } },
    { guestId: G3, name: 'רוני', reach: 'landline', queued: false, last: null },
  ];

  beforeEach(() => {
    runners.gallery_link.state.mockResolvedValue(
      ok({ rows: ROWS, credits: 50, unlimited: false, priceUsd: 0.12 }),
    );
    runners.album_thanks.state.mockResolvedValue(
      ok({ rows: ROWS, credits: 50, unlimited: false, priceUsd: 0.12 }),
    );
  });

  it('previews when, to whom (as the clock will pick them) and the text', async () => {
    const card = (await preview('schedule_gallery_link', {
      invitationId: INV,
      date: '2027-06-18',
      time: '10:00',
    })) as Card;
    expect(runners.gallery_link.state).toHaveBeenCalledWith(USER, INV);
    expect(card.items).toEqual(['דנה כהן']);
    const lines = Object.fromEntries((card.lines ?? []).map((l) => [l.label, l.value]));
    expect(lines['מתי']).toBe('18.06.2027 10:00 (Asia/Jerusalem)');
    expect(lines['נוסח']).toContain('נועה ואיתי');
    expect(card.link?.href).toBe(`/app/invitations/${INV}/gallery?view=share`);

    const all = (await preview('schedule_album_thanks', {
      invitationId: INV,
      date: '2027-06-18',
      time: '10:00',
      audience: 'all',
    })) as Card;
    expect(all.items).toEqual(['דנה כהן', 'יוסי לוי']);
    expectNoWrites();
  });

  it('refuses a past time, an unknown zone and a kind that is not ready', async () => {
    expect(
      await preview('schedule_gallery_link', { invitationId: INV, date: '2026-06-18', time: '10:00' }),
    ).toMatchObject({
      error: 'past',
    });
    expect(
      await preview('schedule_gallery_link', {
        invitationId: INV,
        date: '2027-06-18',
        time: '10:00',
        timeZone: 'Mars/Base',
      }),
    ).toMatchObject({ error: 'time_zone' });
    sched.getSchedule.mockResolvedValue(
      ok({ timeZone: 'Asia/Jerusalem', sends: [], ready: { gallery_link: false } }),
    );
    expect(
      await preview('schedule_gallery_link', { invitationId: INV, date: '2027-06-18', time: '10:00' }),
    ).toMatchObject({
      error: 'not_configured',
    });
    expectNoWrites();
  });

  it("runs setSchedule with the route's body and offers the cancel as undo", async () => {
    sched.setSchedule.mockResolvedValue(
      ok({
        send: {
          kind: 'album_thanks',
          date: '2027-06-18',
          time: '10:00',
          timeZone: 'Asia/Jerusalem',
          runAt: '2027-06-18T07:00:00Z',
          audience: 'unsent',
          status: 'scheduled',
        },
      }),
    );
    const out = await run('schedule_album_thanks', { invitationId: INV, date: '2027-06-18', time: '10:00' });
    expect(sched.setSchedule).toHaveBeenCalledWith(
      USER,
      INV,
      {
        kind: 'album_thanks',
        date: '2027-06-18',
        time: '10:00',
        timeZone: 'Asia/Jerusalem',
        audience: 'unsent',
      },
      { marker: 'scheduleDeps' },
    );
    expect(out).toMatchObject({
      ok: true,
      undo: { tool: 'cancel_scheduled_send', input: { invitationId: INV, kind: 'album_thanks' } },
      changed: ['messages'],
    });
    expect(tool('cancel_scheduled_send').risk).toBe('R1');
  });

  it("maps the scheduler's errors", async () => {
    sched.setSchedule.mockResolvedValue(fail(403, 'feature_off', { feature: 'live_gallery' }));
    expect(
      await run('schedule_gallery_link', {
        invitationId: INV,
        date: '2027-06-18',
        time: '10:00',
        timeZone: 'Europe/London',
      }),
    ).toMatchObject({ ok: false, error: 'feature_off', details: { feature: 'live_gallery' } });
    // the time zone was given: no need to read the schedule
    expect(sched.getSchedule).not.toHaveBeenCalled();
  });

  it('cancel_scheduled_send takes back the waiting send', async () => {
    sched.cancelSchedule.mockResolvedValue(ok({}));
    const out = await run('cancel_scheduled_send', { invitationId: INV, kind: 'gallery_link' });
    expect(sched.cancelSchedule).toHaveBeenCalledWith(
      USER,
      INV,
      { kind: 'gallery_link' },
      { marker: 'scheduleDeps' },
    );
    expect(out).toMatchObject({ ok: true, changed: ['messages'] });
    sched.cancelSchedule.mockResolvedValue(fail(404, 'none'));
    expect(await run('cancel_scheduled_send', { invitationId: INV, kind: 'gallery_link' })).toMatchObject({
      ok: false,
      error: 'none',
    });
  });
});
