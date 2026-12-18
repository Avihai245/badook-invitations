import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const api = vi.hoisted(() => ({
  listGuests: vi.fn(),
  addGuest: vi.fn(),
  updateGuest: vi.fn(),
  setGuestAnswer: vi.fn(),
  setGuestsLanguage: vi.fn(),
  deleteGuests: vi.fn(),
  markGuestsSent: vi.fn(),
  importGuests: vi.fn(),
}));
vi.mock('@/features/invitations/server/guests', () => api);
const billing = vi.hoisted(() => ({ loadAccount: vi.fn() }));
vi.mock('@/features/billing/server/account', () => billing);

import {
  fitGuestLimit,
  guestTools,
  planUploadImport,
  suggestMapping,
} from '@/features/agent-exec/tools/guests';
import type { ToolContext, ToolDef, UploadedTable } from '@/features/agent-exec/server/registry';
import type { HostDeps } from '@/features/invitations/server/host-api';
import type { GuestRecord } from '@/features/invitations/server/guests';

const USER = '00000000-0000-4000-8000-000000000001';
const INV = '11111111-1111-4111-8111-111111111111';
const G1 = '22222222-2222-4222-8222-222222222221';
const G2 = '22222222-2222-4222-8222-222222222222';
const G3 = '22222222-2222-4222-8222-222222222223';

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

const LIST = [
  guest(),
  guest({
    id: G2,
    name: 'יוסי לוי',
    phone: '+972521111111',
    group: 'חברים',
    partySize: 3,
    sendStatus: 'sent',
    sendChannel: 'manual',
    response: { id: 'r1', attending: true, adults: 2, children: 1, source: 'guest', updatedAt: '' },
  }),
  guest({
    id: G3,
    name: 'רוני',
    phone: null,
    group: 'חברים',
    partySize: null,
    sendStatus: 'delivered',
    sendChannel: 'whatsapp',
    response: { id: 'r2', attending: false, adults: 0, children: 0, source: 'host', updatedAt: '' },
  }),
];

const ok = (body: Record<string, unknown>) => ({ status: 200, body: { ok: true, ...body } });

let uploads: Record<string, UploadedTable> = {};
const ctx: ToolContext = {
  userId: USER,
  email: 'host@example.com',
  actingAs: false,
  deps: {} as HostDeps,
  base: 'https://example.test',
  invitationId: INV,
  now: () => Date.parse('2026-12-18T10:00:00Z'),
  upload: async (id) => uploads[id] ?? null,
};

const tool = (name: string): ToolDef => {
  const t = guestTools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
/** parse like the turn does, then run */
const run = (name: string, input: unknown) => tool(name).run(ctx, tool(name).input.parse(input));
const preview = (name: string, input: unknown) => tool(name).preview!(ctx, tool(name).input.parse(input));
const writes = () =>
  [
    api.addGuest,
    api.updateGuest,
    api.setGuestAnswer,
    api.setGuestsLanguage,
    api.deleteGuests,
    api.markGuestsSent,
    api.importGuests,
  ]
    .map((f) => f.mock.calls.length)
    .reduce((a, b) => a + b, 0);

beforeEach(() => {
  vi.clearAllMocks();
  uploads = {};
  api.listGuests.mockResolvedValue(ok({ guests: LIST }));
  billing.loadAccount.mockResolvedValue({ effective: 'pro', limits: { guestsPerInvitation: 1000 } });
});

describe('guest tools: catalogue', () => {
  it('has the expected tools with their risk levels and flags', () => {
    const risks = Object.fromEntries(guestTools.map((t) => [t.name, t.risk]));
    expect(risks).toEqual({
      list_guests: 'R0',
      add_guests: 'R1',
      update_guest: 'R1',
      set_guest_answer: 'R1',
      set_guests_language: 'R1',
      restore_guests_language: 'R1',
      mark_guests_sent: 'R1',
      delete_guests: 'R2',
      import_guests_from_upload: 'R2',
      describe_upload: 'R0',
    });
    for (const t of guestTools) {
      expect(t.group).toBe('guests');
      expect(t.event === true).toBe(t.name !== 'describe_upload');
      if (t.risk === 'R2') expect(typeof t.preview).toBe('function');
    }
    expect(tool('list_guests').untrusted).toBe(true);
    expect(tool('import_guests_from_upload').untrusted).toBe(true);
    expect(tool('describe_upload').untrusted).toBe(true);
    expect(tool('restore_guests_language').hidden).toBe(true);
  });

  it('every input schema converts to an object JSON Schema', async () => {
    const { inputSchemaOf } = await import('@/features/agent-exec/server/registry');
    for (const t of guestTools) expect(inputSchemaOf(t).type).toBe('object');
  });

  it('schemas reject bad input and never take a userId', () => {
    const bad: Array<[string, unknown]> = [
      ['list_guests', { invitationId: 'nope' }],
      ['list_guests', { invitationId: INV, limit: 500 }],
      ['list_guests', { invitationId: INV, status: 'maybe' }],
      ['list_guests', { invitationId: INV, userId: USER }],
      ['add_guests', { invitationId: INV, guests: [] }],
      ['add_guests', { invitationId: INV, guests: Array.from({ length: 51 }, () => ({ name: 'x' })) }],
      ['add_guests', { invitationId: INV, guests: [{ name: '' }] }],
      ['add_guests', { invitationId: INV, guests: [{ name: 'a', language: 'de' }] }],
      ['update_guest', { invitationId: INV, guestId: 'g1', name: 'a' }],
      ['update_guest', { invitationId: INV, guestId: G1, partySize: 0 }],
      ['set_guest_answer', { invitationId: INV, guestId: G1, answer: 'yes' }],
      ['set_guests_language', { invitationId: INV, guestIds: [], language: 'he' }],
      ['mark_guests_sent', { invitationId: INV, guestIds: [G1] }],
      ['delete_guests', { invitationId: INV, guestIds: ['x'] }],
      ['import_guests_from_upload', { invitationId: INV, uploadId: 'u1', columns: {} }],
      [
        'import_guests_from_upload',
        { invitationId: INV, uploadId: 'u1', columns: { name: 'שם', extra: 'x' } },
      ],
      ['describe_upload', { uploadId: '' }],
    ];
    for (const [name, input] of bad)
      expect(tool(name).input.safeParse(input).success, `${name} ${JSON.stringify(input)}`).toBe(false);
  });
});

describe('list_guests', () => {
  it('summarizes the whole list and filters a page, with phones masked', async () => {
    const out = await run('list_guests', { invitationId: INV, status: 'coming' });
    expect(api.listGuests).toHaveBeenCalledWith(USER, INV);
    if (!out.ok) throw new Error(out.error);
    const data = out.data as {
      summary: Record<string, unknown> & { coming: Record<string, number>; byGroup: unknown[] };
      matched: number;
      guests: Array<Record<string, unknown>>;
    };
    expect(data.summary.total).toBe(3);
    expect(data.summary.sent).toBe(2);
    expect(data.summary.answered).toBe(2);
    expect(data.summary.coming).toEqual({ guests: 1, adults: 2, children: 1, people: 3 });
    expect(data.summary.byGroup).toContainEqual({ group: 'חברים', guests: 2, comingPeople: 3 });
    expect(data.matched).toBe(1);
    expect(data.guests[0]).toMatchObject({ id: G2, name: 'יוסי לוי', phone: '•••1111', partySize: 3 });
  });

  it('searches, filters by group and status, and shows phones only when asked', async () => {
    const search = await run('list_guests', { invitationId: INV, search: '050-123', showContacts: true });
    expect(search.ok && (search.data as { guests: Array<{ phone: string }> }).guests).toEqual([
      expect.objectContaining({ id: G1, phone: '+972501234567' }),
    ]);
    const unsent = await run('list_guests', { invitationId: INV, status: 'unsent' });
    expect(unsent.ok && (unsent.data as { matched: number }).matched).toBe(1);
    const group = await run('list_guests', { invitationId: INV, group: 'חברים', status: 'no_answer' });
    expect(group.ok && (group.data as { matched: number }).matched).toBe(0);
    const page = await run('list_guests', { invitationId: INV, limit: 2 });
    expect(page.ok && (page.data as { nextOffset: number }).nextOffset).toBe(2);
  });

  it('maps a 404 from the API to a tool error', async () => {
    api.listGuests.mockResolvedValue({ status: 404, body: { ok: false, code: 'not_found' } });
    const out = await run('list_guests', { invitationId: INV });
    expect(out).toMatchObject({ ok: false, error: 'not_found', message: expect.any(String) });
  });
});

describe('add_guests', () => {
  it('adds each guest with the session user, returns the ids and a delete undo', async () => {
    api.addGuest
      .mockResolvedValueOnce(ok({ guest: guest({ id: G1, name: 'א' }) }))
      .mockResolvedValueOnce({
        status: 409,
        body: { ok: false, code: 'duplicate_phone', guest: { id: G3, name: 'רוני' } },
      })
      .mockResolvedValueOnce(ok({ guest: guest({ id: G2, name: 'ג' }) }));
    const out = await run('add_guests', {
      invitationId: INV,
      guests: [
        { name: 'א', phone: '0501234567', group: 'חברים' },
        { name: 'ב', phone: '0521111111' },
        { name: 'ג' },
      ],
    });
    expect(api.addGuest).toHaveBeenNthCalledWith(1, USER, INV, {
      guest: { name: 'א', phone: '0501234567', group: 'חברים' },
    });
    if (!out.ok) throw new Error(out.error);
    expect(out.data).toMatchObject({
      added: 2,
      guests: [{ id: G1 }, { id: G2 }],
      failed: [{ name: 'ב', error: 'duplicate_phone' }],
    });
    expect(out.undo).toMatchObject({
      tool: 'delete_guests',
      input: { invitationId: INV, guestIds: [G1, G2] },
    });
    expect(out.changed).toEqual(['guests']);
  });

  it('stops at a full list and reports the error when nothing was added', async () => {
    api.addGuest.mockResolvedValue({ status: 402, body: { ok: false, code: 'guest_limit', max: 100 } });
    const out = await run('add_guests', { invitationId: INV, guests: [{ name: 'א' }, { name: 'ב' }] });
    expect(api.addGuest).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ ok: false, error: 'guest_limit', message: expect.any(String) });
  });

  it('maps a 400 invalid to a tool error', async () => {
    api.addGuest.mockResolvedValue({ status: 400, body: { ok: false, code: 'invalid' } });
    const out = await run('add_guests', { invitationId: INV, guests: [{ name: 'א' }] });
    expect(out).toMatchObject({ ok: false, error: 'invalid' });
  });
});

describe('update_guest', () => {
  it('sends the full record with the change and undoes to the previous values', async () => {
    api.updateGuest.mockResolvedValue(ok({ guest: guest({ group: 'עבודה', partySize: 4 }) }));
    const out = await run('update_guest', { invitationId: INV, guestId: G1, group: 'עבודה', partySize: 4 });
    expect(api.updateGuest).toHaveBeenCalledWith(USER, INV, G1, {
      name: 'דנה כהן',
      phone: '+972501234567',
      email: null,
      partySize: 4,
      group: 'עבודה',
    });
    if (!out.ok) throw new Error(out.error);
    expect(out.undo).toEqual({
      tool: 'update_guest',
      input: { invitationId: INV, guestId: G1, group: 'משפחה', partySize: 2 },
      label: expect.any(String),
    });
    // the undo is itself valid input
    expect(tool('update_guest').input.safeParse(out.undo!.input).success).toBe(true);
  });

  it('refuses an empty change and an unknown guest without writing', async () => {
    expect(await run('update_guest', { invitationId: INV, guestId: G1 })).toMatchObject({
      ok: false,
      error: 'invalid',
    });
    expect(
      await run('update_guest', {
        invitationId: INV,
        guestId: '22222222-2222-4222-8222-999999999999',
        name: 'x',
      }),
    ).toMatchObject({ ok: false, error: 'not_found' });
    expect(writes()).toBe(0);
  });

  it('maps a 409 conflict', async () => {
    api.updateGuest.mockResolvedValue({
      status: 409,
      body: { ok: false, code: 'below_confirmed', confirmed: 3 },
    });
    const out = await run('update_guest', { invitationId: INV, guestId: G2, partySize: 1 });
    expect(out).toMatchObject({ ok: false, error: 'below_confirmed', details: { confirmed: 3 } });
  });
});

describe('set_guest_answer', () => {
  it("coming defaults the count to the party size; undo clears the host's answer", async () => {
    api.setGuestAnswer.mockResolvedValue(ok({ guest: guest() }));
    const out = await run('set_guest_answer', { invitationId: INV, guestId: G1, answer: 'coming' });
    expect(api.setGuestAnswer).toHaveBeenCalledWith(USER, INV, G1, {
      kind: 'answer',
      attending: true,
      count: 2,
    });
    expect(out.ok && out.undo?.input).toEqual({ invitationId: INV, guestId: G1, answer: 'no_answer' });
  });

  it("restores a host-set answer, and gives no undo over the guest's own reply or an extra decision", async () => {
    api.setGuestAnswer.mockResolvedValue(ok({ guest: guest() }));
    const host = await run('set_guest_answer', {
      invitationId: INV,
      guestId: G3,
      answer: 'coming',
      count: 2,
    });
    expect(host.ok && host.undo?.input).toEqual({ invitationId: INV, guestId: G3, answer: 'not_coming' });
    const own = await run('set_guest_answer', { invitationId: INV, guestId: G2, answer: 'not_coming' });
    expect(own.ok && own.undo).toBeUndefined();
    const extra = await run('set_guest_answer', { invitationId: INV, guestId: G2, answer: 'approve_extra' });
    expect(api.setGuestAnswer).toHaveBeenLastCalledWith(USER, INV, G2, { kind: 'extra', approve: true });
    expect(extra.ok && extra.undo).toBeUndefined();
  });
});

describe('set_guests_language and mark_guests_sent', () => {
  it('sets a language and undoes to the previous one (or each previous one)', async () => {
    api.setGuestsLanguage.mockResolvedValue(ok({ updated: 1 }));
    const one = await run('set_guests_language', { invitationId: INV, guestIds: [G1], language: 'ru' });
    expect(api.setGuestsLanguage).toHaveBeenCalledWith(USER, INV, { ids: [G1], language: 'ru' });
    expect(one.ok && one.undo).toMatchObject({
      tool: 'set_guests_language',
      input: { invitationId: INV, guestIds: [G1], language: null },
    });

    api.listGuests.mockResolvedValue(ok({ guests: [guest(), guest({ id: G2, language: 'en' })] }));
    const two = await run('set_guests_language', { invitationId: INV, guestIds: [G1, G2], language: 'ru' });
    if (!two.ok) throw new Error(two.error);
    expect(two.undo?.tool).toBe('restore_guests_language');
    api.setGuestsLanguage.mockClear();
    const back = await run('restore_guests_language', two.undo!.input);
    expect(back.ok).toBe(true);
    expect(api.setGuestsLanguage.mock.calls).toEqual([
      [USER, INV, { ids: [G1], language: null }],
      [USER, INV, { ids: [G2], language: 'en' }],
    ]);
  });

  it('marks as sent and undoes only the guests it changed', async () => {
    api.markGuestsSent.mockResolvedValue(ok({ updated: 1 }));
    const out = await run('mark_guests_sent', { invitationId: INV, guestIds: [G1, G2, G3], sent: true });
    expect(api.markGuestsSent).toHaveBeenCalledWith(USER, INV, { ids: [G1, G2, G3], sent: true });
    expect(out.ok && out.undo?.input).toEqual({ invitationId: INV, guestIds: [G1], sent: false });
    const clear = await run('mark_guests_sent', { invitationId: INV, guestIds: [G1, G2, G3], sent: false });
    expect(clear.ok && clear.undo?.input).toEqual({ invitationId: INV, guestIds: [G2], sent: true });
  });
});

describe('delete_guests', () => {
  it('preview lists the names and counts without writing', async () => {
    const card = await preview('delete_guests', { invitationId: INV, guestIds: [G1, G2] });
    expect(card).toMatchObject({ items: ['דנה כהן', 'יוסי לוי'] });
    expect('lines' in card && card.lines).toContainEqual({ label: 'יימחקו', value: '2' });
    expect(writes()).toBe(0);
  });

  it('preview caps the names at 15', async () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      guest({ id: `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`, name: `g${i}` }),
    );
    api.listGuests.mockResolvedValue(ok({ guests: many }));
    const card = await preview('delete_guests', { invitationId: INV, guestIds: many.map((g) => g.id) });
    expect('items' in card && card.items).toHaveLength(16);
    expect('items' in card && card.items?.[15]).toBe('ועוד 5');
  });

  it('preview of unknown guests is an error; run deletes with the session user', async () => {
    expect(
      await preview('delete_guests', {
        invitationId: INV,
        guestIds: ['22222222-2222-4222-8222-999999999999'],
      }),
    ).toMatchObject({
      error: 'not_found',
    });
    api.deleteGuests.mockResolvedValue(ok({ deleted: 2 }));
    const out = await run('delete_guests', { invitationId: INV, guestIds: [G1, G2] });
    expect(api.deleteGuests).toHaveBeenCalledWith(USER, INV, { ids: [G1, G2] });
    expect(out).toMatchObject({ ok: true, data: { deleted: 2 }, changed: ['guests'] });
  });

  it('maps a 404 on run', async () => {
    api.deleteGuests.mockResolvedValue({ status: 404, body: { ok: false, code: 'not_found' } });
    expect(await run('delete_guests', { invitationId: INV, guestIds: [G1] })).toMatchObject({
      ok: false,
      error: 'not_found',
    });
  });
});

describe('importing an attached file', () => {
  const table: UploadedTable = {
    id: 'u1',
    name: 'אורחים.xlsx',
    headers: ['שם פרטי', 'שם משפחה', 'נייד', 'צד', 'כמות', 'מייל'],
    rows: [
      ['דנה', 'כהן', '050-1234567', 'כלה', '2', ''], // already on the list (phone)
      ['משה', 'פרץ', '054-7654321', 'כלה', '3', 'MOSHE@example.com'],
      ['', '', '052-0000000', 'כלה', '1', ''], // no name
      ['שרה', '', '12', 'כלה', '1', ''], // bad phone
      ['אבי', 'ישראלי', '', 'חתן', '', ''], // other side
      ['רוני', '', '', 'כלה', 'many', 'not-an-email'], // already on the list (name), bad cells
      ['ליה', '', '054-7654321', 'כלה', '', ''], // same phone twice in the file
      ['', '', '', '', '', ''],
    ],
  };

  it('maps, filters, normalizes and finds duplicates', () => {
    const plan = planUploadImport(
      table,
      {
        columns: {
          name: 'שם פרטי',
          lastName: 'שם משפחה',
          phone: 'נייד',
          group: 'צד',
          partySize: 'כמות',
          email: 'מייל',
        },
        filter: { column: 'צד', equals: 'כלה' },
        defaults: { language: 'he' },
      },
      LIST,
    );
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.rows).toEqual([
      {
        name: 'משה פרץ',
        phone: '+972547654321',
        email: 'moshe@example.com',
        partySize: 3,
        group: 'כלה',
        language: 'he',
      },
    ]);
    expect(plan.duplicates).toEqual([
      { row: 2, name: 'דנה כהן', by: 'phone' },
      { row: 7, name: 'רוני', by: 'name' },
    ]);
    expect(plan.skippedDuplicates).toBe(2);
    expect(plan.invalid.map((i) => i.reason)).toEqual(['no_name', 'bad_phone', 'duplicate_in_file']);
    expect(plan.filteredOut).toBe(1);
  });

  it('keeps duplicates when asked, fills defaults, and reports an unknown header', () => {
    const plan = planUploadImport(
      table,
      {
        columns: { name: 'שם פרטי', phone: 'נייד' },
        filter: { column: 'צד', contains: 'חת' },
        defaults: { group: 'חתן', partySize: 2 },
        skipDuplicates: false,
      },
      LIST,
    );
    if ('error' in plan) throw new Error(plan.error);
    expect(plan.rows).toEqual([
      { name: 'אבי', phone: null, email: null, partySize: 2, group: 'חתן', language: null },
    ]);
    expect(planUploadImport(table, { columns: { name: 'Name' } }, [])).toEqual({
      error: 'unknown_column',
      column: 'Name',
    });
  });

  it('preview shows counts and a sample without writing', async () => {
    uploads.u1 = table;
    const card = await preview('import_guests_from_upload', {
      invitationId: INV,
      uploadId: 'u1',
      columns: { name: 'שם פרטי', lastName: 'שם משפחה', phone: 'נייד', group: 'צד' },
    });
    expect(api.listGuests).toHaveBeenCalledWith(USER, INV);
    expect(writes()).toBe(0);
    if ('error' in card) throw new Error(card.error);
    expect(card.lines).toContainEqual({ label: 'יתווספו', value: '2' });
    expect(card.lines).toContainEqual({ label: 'כבר ברשימה (ידולגו)', value: '2' });
    expect(card.lines).toContainEqual({ label: 'שורות לא תקינות', value: '3' });
    expect(card.items).toEqual(['משה פרץ', 'אבי ישראלי']);
  });

  it('run imports through importGuests and offers to delete the new guests', async () => {
    uploads.u1 = table;
    api.importGuests.mockResolvedValue(ok({ added: 2, updated: 0, total: 5 }));
    const NEW1 = '44444444-4444-4444-8444-444444444441';
    const NEW2 = '44444444-4444-4444-8444-444444444442';
    api.listGuests
      .mockResolvedValueOnce(ok({ guests: LIST }))
      .mockResolvedValueOnce(ok({ guests: [...LIST, guest({ id: NEW1 }), guest({ id: NEW2 })] }));
    const out = await run('import_guests_from_upload', {
      invitationId: INV,
      uploadId: 'u1',
      columns: { name: 'שם פרטי', lastName: 'שם משפחה', phone: 'נייד', group: 'צד' },
    });
    expect(api.importGuests).toHaveBeenCalledWith(USER, INV, {
      guests: [
        expect.objectContaining({ name: 'משה פרץ', phone: '+972547654321', group: 'כלה' }),
        expect.objectContaining({ name: 'אבי ישראלי', phone: null, group: 'חתן' }),
      ],
    });
    if (!out.ok) throw new Error(out.error);
    expect(out.data).toMatchObject({ added: 2, skippedDuplicates: 2, invalid: 3 });
    expect(out.undo).toMatchObject({
      tool: 'delete_guests',
      input: { invitationId: INV, guestIds: [NEW1, NEW2] },
    });
    expect(out.changed).toEqual(['guests']);
  });

  it('a missing upload, a bad filter and an API failure are tool errors', async () => {
    const input = { invitationId: INV, uploadId: 'gone', columns: { name: 'שם פרטי' } };
    expect(await run('import_guests_from_upload', input)).toMatchObject({
      ok: false,
      error: 'upload_not_found',
    });
    expect(await preview('import_guests_from_upload', input)).toMatchObject({ error: 'upload_not_found' });
    uploads.u1 = table;
    expect(
      await run('import_guests_from_upload', { ...input, uploadId: 'u1', filter: { column: 'צד' } }),
    ).toMatchObject({ ok: false, error: 'invalid' });
    api.importGuests.mockResolvedValue({
      status: 402,
      body: { ok: false, code: 'guest_limit', max: 100, plan: 'free' },
    });
    expect(await run('import_guests_from_upload', { ...input, uploadId: 'u1' })).toMatchObject({
      ok: false,
      error: 'guest_limit',
      details: { max: 100, plan: 'free' },
    });
  });
});

describe('the plan limit on an import', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      name: `אורח ${i}`,
      phone: null,
      email: null,
      partySize: null,
      group: null,
      language: null,
    }));
  const plan = (r = rows(5)) => ({
    rows: r,
    duplicates: [],
    skippedDuplicates: 0,
    invalid: [],
    warnings: [],
    filteredOut: 0,
    truncated: 0,
  });

  it('keeps the new rows that fit, in order, and counts the rest; updates never count', () => {
    const fit = fitGuestLimit(plan(), LIST, 5);
    expect(fit).toMatchObject({ room: 2, overLimit: 3 });
    expect(fit.plan.rows.map((r) => r.name)).toEqual(['אורח 0', 'אורח 1']);
    const withUpdate = plan([...rows(3), { ...rows(1)[0]!, name: 'רוני' }]);
    expect(fitGuestLimit(withUpdate, LIST, 4).plan.rows.map((r) => r.name)).toEqual(['אורח 0', 'רוני']);
    expect(fitGuestLimit(plan(), LIST, 1000)).toMatchObject({ overLimit: 0, room: 997 });
    expect(fitGuestLimit(plan(), LIST, 2)).toMatchObject({ overLimit: 5, room: 0 });
  });

  it('a short list of new guests goes in at once; a long one, updates or the limit wait for the host', async () => {
    const t = guestTools.find((x) => x.name === 'import_guests_from_upload')!;
    const level = (input: Record<string, unknown>) =>
      t.riskFor!(ctx, t.input.parse({ invitationId: INV, columns: { name: 'שם' }, ...input }));
    uploads.s = { id: 's', name: 's.csv', headers: ['שם'], rows: [['חדש א'], ['חדש ב']] };
    uploads.l = {
      id: 'l',
      name: 'l.csv',
      headers: ['שם'],
      rows: Array.from({ length: 21 }, (_, i) => [`ח ${i}`]),
    };
    uploads.d = { id: 'd', name: 'd.csv', headers: ['שם'], rows: [['רוני']] };
    expect(await level({ uploadId: 's' })).toBe('R1');
    expect(await level({ uploadId: 'l' })).toBe('R2');
    expect(await level({ uploadId: 'd', skipDuplicates: false })).toBe('R2');
    expect(await level({ uploadId: 'gone' })).toBe('R2');
    billing.loadAccount.mockResolvedValue({ effective: 'free', limits: { guestsPerInvitation: 4 } });
    expect(await level({ uploadId: 's' })).toBe('R2');
  });

  it('imports what fits, says how many wait for an upgrade, and refuses when nothing fits', async () => {
    const big: UploadedTable = {
      id: 'u9',
      name: 'big.csv',
      headers: ['שם'],
      rows: Array.from({ length: 6 }, (_, i) => [`חדש ${i}`]),
    };
    uploads.u9 = big;
    billing.loadAccount.mockResolvedValue({ effective: 'free', limits: { guestsPerInvitation: 5 } });
    const input = { invitationId: INV, uploadId: 'u9', columns: { name: 'שם' } };
    const card = await preview('import_guests_from_upload', input);
    if ('error' in card) throw new Error(card.error);
    expect(card.lines).toContainEqual({ label: 'יתווספו', value: '2' });
    expect(card.lines?.find((l) => l.label === 'מעבר למגבלת החבילה')?.value).toContain('4');

    api.importGuests.mockResolvedValue(ok({ added: 2, updated: 0, total: 5 }));
    const out = await run('import_guests_from_upload', input);
    expect((api.importGuests.mock.calls[0]![2] as { guests: unknown[] }).guests).toHaveLength(2);
    expect(out).toMatchObject({ ok: true, data: { added: 2, overPlanLimit: 4, planLimit: { max: 5 } } });

    billing.loadAccount.mockResolvedValue({ effective: 'free', limits: { guestsPerInvitation: 3 } });
    expect(await run('import_guests_from_upload', input)).toMatchObject({
      ok: false,
      error: 'guest_limit',
      details: { max: 3, plan: 'free', waiting: 6 },
    });
  });
});

describe('describe_upload', () => {
  it('returns headers, the row count, a sample and a suggested mapping', async () => {
    uploads.u2 = {
      id: 'u2',
      name: 'list.csv',
      headers: ['שם', 'טלפון', 'קבוצה', 'מוזמנים'],
      rows: Array.from({ length: 12 }, (_, i) => [
        `אורח ${i}`,
        `05012345${String(i).padStart(2, '0')}`,
        'חברים',
        '2',
      ]),
    };
    const out = await run('describe_upload', { uploadId: 'u2' });
    if (!out.ok) throw new Error(out.error);
    expect(out.data).toMatchObject({
      headers: ['שם', 'טלפון', 'קבוצה', 'מוזמנים'],
      rowCount: 12,
      suggestedColumns: { name: 'שם', phone: 'טלפון', group: 'קבוצה', partySize: 'מוזמנים' },
      readable: 12,
    });
    expect((out.data as { sample: unknown[] }).sample).toHaveLength(10);
    expect(await run('describe_upload', { uploadId: 'nope' })).toMatchObject({
      ok: false,
      error: 'upload_not_found',
    });
  });

  it('suggests first and last name columns and English headers', () => {
    expect(
      suggestMapping({
        headers: ['First Name', 'Last Name', 'Mobile', 'Side', 'Qty'],
        rows: [['A', 'B', '0501234567', 'x', '2']],
      }),
    ).toEqual({
      name: 'First Name',
      lastName: 'Last Name',
      phone: 'Mobile',
      group: 'Side',
      partySize: 'Qty',
    });
  });
});
