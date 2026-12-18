import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc: vi.fn() }) }));

const TOKEN = 'AbCdEfGhIjKlMnOp';

describe('answer buttons', () => {
  it('carry the answer and the guest token, and read back only their own shape', async () => {
    const { replyPayloads, parseReplyPayload } = await import('@/features/whatsapp/rsvp-buttons');
    expect(replyPayloads(TOKEN)).toEqual([`rsvp:yes:${TOKEN}`, `rsvp:no:${TOKEN}`, `rsvp:maybe:${TOKEN}`]);
    expect(parseReplyPayload(`rsvp:maybe:${TOKEN}`)).toEqual({ answer: 'maybe', token: TOKEN });
    for (const bad of [
      null,
      '',
      'rsvp:yes:short',
      `rsvp:later:${TOKEN}`,
      `x rsvp:yes:${TOKEN}`,
      `rsvp:yes:${TOKEN}!`,
    ])
      expect(parseReplyPayload(bad)).toBeNull();
  });

  it('go on the template in Meta’s order: picture, body, the answers, then the link at the next index', async () => {
    const { templateComponents } = await import('@/features/whatsapp/cloud-api');
    const c = templateComponents({
      body: ['a', 'b'],
      button: 'noa?g=x',
      quickReplies: ['p0', 'p1', 'p2'],
      headerImage: 'https://x.test/og.png',
    }) as { type: string; sub_type?: string; index?: string; parameters: unknown[] }[];
    expect(c.map((x) => `${x.type}${x.sub_type ? ':' + x.sub_type + ':' + x.index : ''}`)).toEqual([
      'header',
      'body',
      'button:quick_reply:0',
      'button:quick_reply:1',
      'button:quick_reply:2',
      'button:url:3',
    ]);
    expect(c[2]!.parameters).toEqual([{ type: 'payload', payload: 'p0' }]);
    // without buttons: as before (the link at index 0, no picture)
    const plain = templateComponents({ body: ['a'], button: 's' }) as { type: string; index?: string }[];
    expect(plain.map((x) => x.type)).toEqual(['body', 'button']);
    expect(plain[1]!.index).toBe('0');
  });
});

describe('what guests send', () => {
  const hook = (message: unknown) => ({
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1' }, messages: [message] } }],
      },
    ],
  });

  it('reads a typed message, a tapped template button and an interactive reply', async () => {
    const { inboundOf } = await import('@/features/whatsapp/cloud-api');
    expect(inboundOf(hook({ id: 'w1', from: '972501234567', type: 'text', text: { body: 'שלום' } }))).toEqual(
      [
        {
          id: 'w1',
          from: '+972501234567',
          text: 'שלום',
          kind: 'text',
          payload: null,
          context: null,
          at: null,
        },
      ],
    );
    const [b] = inboundOf(
      hook({
        id: 'w2',
        from: '972501234567',
        type: 'button',
        context: { id: 'wamid.SENT' },
        timestamp: '1797480000',
        button: { text: 'כן, אגיע', payload: `rsvp:yes:${TOKEN}` },
      }),
    );
    expect(b).toMatchObject({
      at: new Date(1797480000 * 1000).toISOString(),
      kind: 'button',
      text: 'כן, אגיע',
      payload: `rsvp:yes:${TOKEN}`,
      context: 'wamid.SENT',
    });
    const [i] = inboundOf(
      hook({
        id: 'w3',
        from: '972501234567',
        type: 'interactive',
        interactive: { type: 'button_reply', button_reply: { id: `rsvp:no:${TOKEN}`, title: 'לא' } },
      }),
    );
    expect(i).toMatchObject({ kind: 'button', payload: `rsvp:no:${TOKEN}` });
    const [p] = inboundOf(hook({ id: 'w4', from: '972501234567', type: 'image', image: {} }));
    expect(p).toMatchObject({ kind: 'other', payload: null });
  });

  it('takes "wrong" in every language as a stop', async () => {
    const { isStopRequest } = await import('@/features/whatsapp/opt-out');
    for (const w of ['טעות', 'WRONG', 'ошибка', 'خطأ', 'erreur', 'error', 'הסר'])
      expect(isStopRequest(w), w).toBe(true);
    expect(isStopRequest('אולי נגיע, תודה')).toBe(false);
  });
});

describe('handling a guest’s message', () => {
  const setup = async (
    over: Partial<{
      eventIn: number;
      recorded: unknown;
      button: unknown;
      partySize: number | null;
      attending: boolean | null;
      adults: number | null;
      countAsked: boolean;
    }> = {},
  ) => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const base = FIXTURES['wedding-he-en'];
    const start = new Date(Date.now() + (over.eventIn ?? 30) * 86_400_000);
    const doc = {
      ...base,
      event: {
        ...base.event,
        date: start.toISOString().slice(0, 10),
        startTime: '19:00',
        endTime: '23:00',
        rsvpDeadline: null,
      },
    };
    const guest = {
      guestId: 'g1',
      invitationId: 'i1',
      name: 'דנה לוי',
      token: TOKEN,
      slug: 'noa-and-itay',
      language: null,
      document: doc,
      published: true,
      partySize: 'partySize' in over ? over.partySize : 1,
      attending: over.attending ?? null,
      adults: over.adults ?? null,
      countAsked: over.countAsked ?? false,
    };
    const calls: { fn: string; args: unknown }[] = [];
    const sent: { to: string; text: string; link?: { url: string } }[] = [];
    const deps = {
      rpc: vi.fn(async (fn: string, args: unknown) => {
        calls.push({ fn, args });
        if (fn === 'whatsapp_inbound_record')
          return over.recorded ?? { new: true, invitationId: 'i1', guestId: 'g1', repliedToday: false };
        if (fn === 'whatsapp_rsvp_guest' || fn === 'whatsapp_rsvp_guest_by_id') return guest;
        if (fn === 'whatsapp_rsvp_button')
          return over.button ?? { ok: true, answer: 'yes', attending: true, count: 2, replaced: false };
        if (fn === 'whatsapp_rsvp_count') {
          const a = args as { p_adults: number; p_children: number };
          return {
            ok: true,
            attending: a.p_adults + a.p_children > 0,
            adults: a.p_adults,
            children: a.p_children,
            replaced: true,
          };
        }
        return null;
      }) as never,
      send: vi.fn(async (to: string, m: { text: string; link?: { url: string } }) => {
        sent.push({ to, ...m });
        return { ok: true as const, id: 'wamid.R' };
      }),
      optOut: vi.fn(async () => undefined),
      notify: vi.fn(async () => undefined),
      now: () => Date.now(),
    };
    const { handleInbound } = await import('@/features/whatsapp/replies');
    return { deps, calls, sent, run: (m: unknown[]) => handleInbound(m as never, deps.optOut, deps) };
  };
  const msg = (over: object) => ({
    id: 'w1',
    from: '+972501234567',
    text: '',
    kind: 'text',
    payload: null,
    context: null,
    ...over,
  });

  it('records a tap, confirms it to the guest with their link, and tells the host', async () => {
    const s = await setup();
    await s.run([msg({ kind: 'button', text: 'כן, אגיע', payload: `rsvp:yes:${TOKEN}` })]);
    expect(s.calls.find((c) => c.fn === 'whatsapp_rsvp_button')?.args).toMatchObject({
      p_guest_id: 'g1',
      p_answer: 'yes',
    });
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.link?.url).toContain(`g=${TOKEN}`);
    expect(s.deps.notify).toHaveBeenCalledWith(
      expect.objectContaining({ reply: expect.objectContaining({ attending: true, adults: 2 }) }),
    );
  });

  it('a "yes" from a guest invited with more people, or with no count set, records nothing and asks how many, here or at the link', async () => {
    for (const partySize of [5, null]) {
      const s = await setup({ partySize });
      await s.run([msg({ kind: 'button', text: 'כן, אגיע', payload: `rsvp:yes:${TOKEN}` })]);
      expect(s.calls.some((c) => c.fn === 'whatsapp_rsvp_button')).toBe(false);
      expect(s.calls.find((c) => c.fn === 'whatsapp_count_asked')?.args).toEqual({ p_guest_id: 'g1' });
      expect(s.sent).toHaveLength(1);
      expect(s.sent[0]!.text).toContain('כמה תגיעו');
      expect(s.sent[0]!.text).not.toContain(String(partySize ?? 'x'));
      expect(s.sent[0]!.link?.url).toContain(`g=${TOKEN}`);
      expect(s.deps.notify).not.toHaveBeenCalled();
    }
  });

  it('a "yes" from a guest of more who already gave a count is recorded as before; "no" always is', async () => {
    const given = await setup({ partySize: 5, attending: true, adults: 3 });
    await given.run([msg({ kind: 'button', payload: `rsvp:yes:${TOKEN}` })]);
    expect(given.calls.some((c) => c.fn === 'whatsapp_rsvp_button')).toBe(true);
    const no = await setup({
      partySize: 5,
      button: { ok: true, answer: 'no', attending: false, count: 0, replaced: false },
    });
    await no.run([msg({ kind: 'button', payload: `rsvp:no:${TOKEN}` })]);
    expect(no.calls.find((c) => c.fn === 'whatsapp_rsvp_button')?.args).toMatchObject({ p_answer: 'no' });
  });

  it('"not sure yet" is noted without telling the host', async () => {
    const s = await setup({
      button: { ok: true, answer: 'maybe', attending: null, count: null, replaced: false },
    });
    await s.run([msg({ kind: 'button', payload: `rsvp:maybe:${TOKEN}` })]);
    expect(s.sent).toHaveLength(1);
    expect(s.deps.notify).not.toHaveBeenCalled();
  });

  it('after the event no answer is recorded: the guest is told', async () => {
    const s = await setup({ eventIn: -3 });
    await s.run([msg({ kind: 'button', payload: `rsvp:yes:${TOKEN}` })]);
    expect(s.calls.some((c) => c.fn === 'whatsapp_rsvp_button')).toBe(false);
    expect(s.sent).toHaveLength(1);
  });

  it('a message delivered twice is handled once', async () => {
    const s = await setup({ recorded: { new: false } });
    await s.run([msg({ kind: 'button', payload: `rsvp:yes:${TOKEN}` })]);
    expect(s.calls.map((c) => c.fn)).toEqual(['whatsapp_inbound_record']);
    expect(s.sent).toHaveLength(0);
  });

  it('"wrong" stops messages to that phone and confirms it', async () => {
    const s = await setup();
    await s.run([msg({ text: 'טעות' })]);
    expect(s.deps.optOut).toHaveBeenCalledWith('+972501234567');
    expect(s.sent).toHaveLength(1);
  });

  it('a written message gets one automatic answer a day, with the personal link', async () => {
    const s = await setup();
    await s.run([msg({ text: 'מה הכתובת?' })]);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.link?.url).toContain(`g=${TOKEN}`);
    expect(s.calls.slice(-2).map((c) => c.fn)).toEqual(['whatsapp_inbound_replied', 'whatsapp_inbound_done']);
    const again = await setup({ recorded: { new: true, guestId: 'g1', repliedToday: true } });
    await again.run([msg({ text: 'עוד שאלה' })]);
    expect(again.sent).toHaveLength(0);
  });

  it('after being asked, the number the guest writes is their answer: recorded, confirmed, the host told', async () => {
    const s = await setup({ partySize: 5, countAsked: true });
    await s.run([msg({ text: 'נגיע 3' })]);
    expect(s.calls.find((c) => c.fn === 'whatsapp_rsvp_count')?.args).toMatchObject({
      p_guest_id: 'g1',
      p_adults: 3,
      p_children: 0,
    });
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.text).toContain('3 מבוגרים');
    expect(s.sent[0]!.link?.url).toContain(`g=${TOKEN}`);
    expect(s.deps.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        reply: expect.objectContaining({ attending: true, adults: 3, children: 0 }),
      }),
    );
    const kids = await setup({ partySize: 5, countAsked: true });
    await kids.run([msg({ text: '2 מבוגרים וילד אחד' })]);
    expect(kids.calls.find((c) => c.fn === 'whatsapp_rsvp_count')?.args).toMatchObject({
      p_adults: 2,
      p_children: 1,
    });
    expect(kids.sent[0]!.text).toContain('2 מבוגרים וילד אחד');
  });

  it('more than invited is theirs to ask for at the link; a question, or a guest not asked, gets the usual answer', async () => {
    const over = await setup({ partySize: 2, countAsked: true });
    await over.run([msg({ text: '4' })]);
    expect(over.calls.some((c) => c.fn === 'whatsapp_rsvp_count')).toBe(false);
    expect(over.sent[0]!.text).not.toContain('2');
    expect(over.sent[0]!.link?.url).toContain(`g=${TOKEN}`);
    const question = await setup({ partySize: 5, countAsked: true });
    await question.run([msg({ text: 'אפשר להגיע עם 2 ילדים?' })]);
    expect(question.calls.some((c) => c.fn === 'whatsapp_rsvp_count')).toBe(false);
    expect(question.sent[0]!.text).toContain('הודעה אוטומטית');
    const unclear = await setup({ partySize: 5, countAsked: true });
    await unclear.run([msg({ text: 'בטח שנגיע, מחכים!' })]);
    expect(unclear.calls.some((c) => c.fn === 'whatsapp_rsvp_count')).toBe(false);
    expect(unclear.sent[0]!.text).toContain('כתבו לנו רק מספר');
    expect(unclear.calls.slice(-2).map((c) => c.fn)).toEqual([
      'whatsapp_inbound_replied',
      'whatsapp_inbound_done',
    ]);
    const unclearAgain = await setup({
      partySize: 5,
      countAsked: true,
      recorded: { new: true, guestId: 'g1', repliedToday: true },
    });
    await unclearAgain.run([msg({ text: 'מחכים!' })]);
    expect(unclearAgain.sent).toHaveLength(0);
    const notAsked = await setup({ partySize: 5 });
    await notAsked.run([msg({ text: '3' })]);
    expect(notAsked.calls.some((c) => c.fn === 'whatsapp_rsvp_count')).toBe(false);
  });

  it('one message failing doesn’t stop the rest, isn’t marked done, and fails the delivery (Meta sends it again)', async () => {
    const s = await setup();
    s.deps.send.mockRejectedValueOnce(new Error('boom'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(s.run([msg({ id: 'a', text: 'שלום' }), msg({ id: 'b', text: 'טעות' })])).rejects.toThrow(
      /a/,
    );
    expect(s.deps.optOut).toHaveBeenCalled();
    const done = s.calls
      .filter((c) => c.fn === 'whatsapp_inbound_done')
      .map((c) => (c.args as { p_wa_id: string }).p_wa_id);
    expect(done).toEqual(['b']);
    // let go at once, so Meta's next delivery of it is handled
    const released = s.calls
      .filter((c) => c.fn === 'whatsapp_inbound_release')
      .map((c) => (c.args as { p_wa_id: string }).p_wa_id);
    expect(released).toEqual(['a']);
    spy.mockRestore();
  });

  it('a copy of one still being handled isn’t marked done: the delivery fails, Meta comes back', async () => {
    const s = await setup({ recorded: { new: false, retry: true, busy: true } });
    await expect(s.run([msg({ id: 'w9', kind: 'button', payload: `rsvp:yes:${TOKEN}` })])).rejects.toThrow(
      /w9/,
    );
    expect(s.calls.some((c) => c.fn === 'whatsapp_inbound_done')).toBe(false);
    expect(s.calls.some((c) => c.fn === 'whatsapp_inbound_release')).toBe(false);
    expect(s.sent).toHaveLength(0);
  });

  it('an old tap delivered again after a newer answer is left be: no message, no note to the host', async () => {
    const s = await setup({
      button: { ok: true, stale: true, answer: 'yes', attending: false, count: null, replaced: false },
    });
    const at = new Date(Date.now() - 86_400_000).toISOString();
    await s.run([msg({ kind: 'button', payload: `rsvp:yes:${TOKEN}`, at })]);
    expect(s.calls.find((c) => c.fn === 'whatsapp_rsvp_button')?.args).toMatchObject({ p_at: at });
    expect(s.sent).toHaveLength(0);
    expect(s.deps.notify).not.toHaveBeenCalled();
  });

  it('a tap whose invitation no longer takes answers is told so, not left in silence', async () => {
    const s = await setup();
    const rpc = s.deps.rpc as unknown as ReturnType<typeof vi.fn<(fn: string, args: unknown) => unknown>>;
    const base = rpc.getMockImplementation()!;
    rpc.mockImplementation(async (fn: string, args: unknown) =>
      fn === 'whatsapp_rsvp_guest' ? null : base(fn, args),
    );
    await s.run([msg({ kind: 'button', payload: `rsvp:yes:${TOKEN}` })]);
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0]!.text).toContain('לא הצלחנו לרשום');
  });
});

describe('the delivery report', () => {
  const row = (over: object) => ({
    id: 'x',
    kind: 'invitation',
    guestId: 'g1',
    name: 'דנה',
    status: 'failed',
    error: null,
    at: '2026-12-01T10:00:00Z',
    retryAt: null,
    phone: '+972501234567',
    token: TOKEN,
    ...over,
  });

  it('names why a message didn’t arrive', async () => {
    const { missReason } = await import('@/features/invitations/app/messages/DeliveryReport');
    expect(missReason(row({ error: '131026 not on WhatsApp' }) as never)).toBe('notOnWhatsApp');
    expect(missReason(row({ error: '131049 ecosystem' }) as never)).toBe('held');
    expect(missReason(row({ status: 'queued', retryAt: '2026-12-02T10:00:00Z' }) as never)).toBe('retry');
    expect(missReason(row({ error: 'event_started' }) as never)).toBe('late');
    expect(missReason(row({ status: 'read' }) as never)).toBeNull();
  });

  it('lists only the latest message of each kind to each guest', async () => {
    const { missed } = await import('@/features/invitations/app/messages/DeliveryReport');
    const out = missed([
      row({ id: 'old', error: '131049' }),
      row({ id: 'new', status: 'delivered', at: '2026-12-03T10:00:00Z' }),
      row({ id: 'other', guestId: 'g2', error: '131026' }),
    ] as never);
    expect(out.map((r) => r.id)).toEqual(['other']);
  });

  it('writes the message for the host’s own WhatsApp with the personal link', async () => {
    const { ownMessage, waLink } = await import('@/features/invitations/app/messages/DeliveryReport');
    const values = { hosts: 'נועה ואיתי', event: 'לחתונה', date: 'יום חמישי', place: 'הגן' };
    const text = ownMessage(row({}) as never, 'he', values as never, 'https://rsvp.badooks.com', 'noa');
    expect(text).toContain('דנה');
    expect(text).toContain(`https://rsvp.badooks.com/i/noa?g=${TOKEN}`);
    expect(waLink('+972 50-123-4567', 'שלום')).toBe(
      `https://wa.me/972501234567?text=${encodeURIComponent('שלום')}`,
    );
  });
});

describe('a scheduled message that didn’t go out', () => {
  it('reaches the host by email and WhatsApp, in their language, with why and where to fix it', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const { alertStage } = await import('@/features/whatsapp/stage-alerts');
    const email = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ ok: true as const, id: 'wamid.A' }));
    const target = {
      email: 'host@example.com',
      phone: '+972507678172',
      reach: 'ok' as const,
      invitationId: 'i1',
      key: 'followup1',
      kind: 'followup' as const,
      label: null,
      sendAt: '2026-12-20T10:00:00Z',
      status: 'failed',
      outcome: { code: 'credits', needed: 12, balance: 3 },
      document: FIXTURES['wedding-he-en'],
    };
    const deps = {
      target: async () => target,
      email,
      send,
      template: 'badook_host_alert',
      base: 'https://x.test',
    };
    await alertStage('s1', deps);
    const mail = (email.mock.calls[0] as unknown as [{ to: string; text: string }])[0];
    expect(mail.to).toBe('host@example.com');
    expect(mail.text).toContain('12');
    expect(mail.text).toContain('https://x.test/app/invitations/i1/guests/whatsapp?tab=smart');
    const wa = (send.mock.calls[0] as unknown as [{ to: string; body: string[]; button: string }])[0];
    expect(wa).toMatchObject({ to: '+972507678172', button: 'i1/guests/whatsapp?tab=smart' });
    expect(wa.body).toHaveLength(3);
    // a stage that went out, or a phone that can't get WhatsApp: no WhatsApp alert
    send.mockClear();
    await alertStage('s1', { ...deps, target: async () => ({ ...target, reach: 'opted_out' as const }) });
    expect(send).not.toHaveBeenCalled();
    email.mockClear();
    await alertStage('s1', { ...deps, target: async () => ({ ...target, status: 'done' }) });
    expect(email).not.toHaveBeenCalled();
  });
});

describe('the second generation of templates', () => {
  it('puts the new footer before the buttons, keeping the rest', async () => {
    const { withFooter } = await import('@/features/whatsapp/meta-templates');
    const out = withFooter(
      [
        { type: 'BODY', text: 'b' },
        { type: 'FOOTER', text: 'old' },
        { type: 'BUTTONS', buttons: [] },
      ],
      'new',
    );
    expect(out).toEqual([
      { type: 'BODY', text: 'b' },
      { type: 'FOOTER', text: 'new' },
      { type: 'BUTTONS', buttons: [] },
    ]);
  });
});

describe('the host’s delivery report', () => {
  const round = (over: object = {}) => ({
    total: 100,
    delivered: 70,
    pending: 3,
    retrying: 20,
    notOnWhatsApp: 5,
    held: 0,
    optedOut: 1,
    other: 1,
    kinds: ['invitation'],
    ...over,
  });

  it('tells the host every round worth telling, and each reason in plain words', async () => {
    const { worthReporting, reportParts } = await import('@/features/whatsapp/delivery-reports');
    expect(worthReporting({ round: round(), retry: null })).toBe(true);
    // a test send that arrived: nothing to say; one that didn't: said
    const one = round({
      total: 1,
      delivered: 1,
      pending: 0,
      retrying: 0,
      notOnWhatsApp: 0,
      optedOut: 0,
      other: 0,
    });
    expect(worthReporting({ round: one, retry: null })).toBe(false);
    expect(worthReporting({ round: { ...one, delivered: 0, notOnWhatsApp: 1 }, retry: null })).toBe(true);
    expect(
      worthReporting({
        round: null,
        retry: { total: 2, delivered: 1, pending: 0, failed: 1, kinds: ['invitation'] },
      }),
    ).toBe(true);
    const [p] = reportParts({ round: round(), retry: null }, 'he');
    expect(p).toMatchObject({ got: 70, total: 100, what: 'ההזמנה', missing: 27 });
    expect(p!.details).toHaveLength(5);
    expect(p!.details.join(' ')).toContain('20 עוכבו על ידי וואטסאפ');
    expect(p!.details.join(' ')).toContain('5 מספרים לא רשומים בוואטסאפ');
  });

  it('emails and messages the host with the numbers and the list’s link', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const { deliverReport } = await import('@/features/whatsapp/delivery-reports');
    const email = vi.fn(async () => undefined);
    const send = vi.fn(async () => ({ ok: true as const, id: 'wamid.D' }));
    const target = {
      invitationId: 'i1',
      round: round(),
      retry: null,
      email: 'host@example.com',
      phone: '+972507678172',
      reach: 'ok' as const,
      document: FIXTURES['wedding-he-en'],
    };
    const deps = { email, send, template: 'badook_delivery_report', base: 'https://x.test' };
    expect(await deliverReport(target, deps)).toBe(true);
    const mail = (email.mock.calls[0] as unknown as [{ text: string; subject: string }])[0];
    expect(mail.text).toContain('70 מתוך 100');
    expect(mail.text).toContain('https://x.test/app/invitations/i1/guests/whatsapp#delivery-report');
    const wa = (send.mock.calls[0] as unknown as [{ body: string[]; button: string }])[0];
    expect(wa.body.slice(0, 3)).toEqual(['70', '100', 'ההזמנה']);
    expect(wa.body[3]).not.toMatch(/\n/);
    expect(wa.button).toBe('i1/guests/whatsapp#delivery-report');
    // no approved template yet: the email alone
    send.mockClear();
    await deliverReport(target, { ...deps, template: '' });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('the answer buttons as Meta takes them', () => {
  it('are the only buttons, plain words (no emoji), up to 25 characters', async () => {
    const { TEMPLATE_TEXT, REMINDER_TEMPLATE_TEXT } = await import('@/features/whatsapp/template-text');
    for (const t of [TEMPLATE_TEXT, REMINDER_TEMPLATE_TEXT])
      for (const v of Object.values(t))
        for (const r of v.replies ?? []) {
          expect(r.length).toBeLessThanOrEqual(25);
          expect(r).not.toMatch(/\p{Extended_Pictographic}/u);
        }
    const { templateComponents } = await import('@/features/whatsapp/cloud-api');
    const c = templateComponents({
      body: ['a', 'b', 'c', 'd', 'noa?g=x'],
      button: null,
      quickReplies: ['p0', 'p1', 'p2'],
    });
    expect(c.map((x) => (x as { type: string }).type)).toEqual(['body', 'button', 'button', 'button']);
  });
});

describe('manual sends set for later', () => {
  it('a send to guests who already have the invitation says so', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const { runScheduledSends } = await import('@/features/whatsapp/scheduled-sends');
    const send = vi.fn(async () => ({
      status: 422,
      body: { ok: false, code: 'nobody', skipped: { received: 1 } },
    }));
    const done = vi.fn(async () => ({
      email: 'h@x.test',
      invitationId: 'i1',
      kind: 'invitation' as const,
      guests: 1,
      sendAt: '',
      document: FIXTURES['wedding-he-en'],
    }));
    const email = vi.fn(async () => undefined);
    const c = {
      id: 'a',
      invitationId: 'i1',
      ownerId: 'u1',
      ownerEmail: null,
      kind: 'invitation',
      guestIds: ['g1'],
      resend: false,
      sendAt: '',
    };
    await runScheduledSends({ claim: async () => [c] as never[], send, done, email, base: 'https://x.test' });
    expect(done).toHaveBeenCalledWith('a', 'failed', { code: 'nobody', skipped: { received: 1 } });
    expect((email.mock.calls[0] as unknown as [{ text: string }])[0].text).toContain('כבר קיבלו את ההזמנה');
  });

  it('go like a send now at their time; one that can’t is marked with why and the host emailed', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const { runScheduledSends } = await import('@/features/whatsapp/scheduled-sends');
    const claimed = [
      {
        id: 'a',
        invitationId: 'i1',
        ownerId: 'u1',
        ownerEmail: 'h@x.test',
        kind: 'reminder',
        guestIds: ['g1'],
        resend: false,
        sendAt: '',
      },
      {
        id: 'b',
        invitationId: 'i1',
        ownerId: 'u1',
        ownerEmail: 'h@x.test',
        kind: 'event_update',
        guestIds: ['g2'],
        resend: false,
        sendAt: '',
      },
    ] as never[];
    const send = vi
      .fn()
      .mockResolvedValueOnce({ status: 200, body: { ok: true, queued: 1 } })
      .mockResolvedValueOnce({ status: 402, body: { ok: false, code: 'credits', needed: 1, balance: 0 } });
    const done = vi.fn(async () => ({
      email: 'h@x.test',
      invitationId: 'i1',
      kind: 'event_update' as const,
      guests: 1,
      sendAt: '',
      document: FIXTURES['wedding-he-en'],
    }));
    const email = vi.fn(async () => undefined);
    const r = await runScheduledSends({
      claim: async () => claimed,
      send,
      done,
      email,
      base: 'https://x.test',
    });
    expect(r).toEqual({ sent: 1, failed: 1 });
    expect(done).toHaveBeenNthCalledWith(1, 'a', 'done', { queued: 1 });
    expect(done).toHaveBeenNthCalledWith(2, 'b', 'failed', { code: 'credits', needed: 1, balance: 0 });
    expect(email).toHaveBeenCalledTimes(1);
    const mail = (email.mock.calls[0] as unknown as [{ text: string }])[0];
    expect(mail.text).toContain('חסרו קרדיטים');
    expect(mail.text).toContain('https://x.test/app/invitations/i1/guests/whatsapp');
  });

  it('one for before the event that waited out Shabbat past its start isn’t sent (nor charged)', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const { runScheduledSends } = await import('@/features/whatsapp/scheduled-sends');
    const started = {
      ...FIXTURES['wedding-he-en'],
      event: {
        ...FIXTURES['wedding-he-en'].event,
        date: new Date(Date.now() - 3_600_000).toISOString().slice(0, 10),
        startTime: '00:00',
      },
    };
    const c = {
      id: 'a',
      invitationId: 'i1',
      ownerId: 'u1',
      ownerEmail: null,
      kind: 'event_reminder',
      guestIds: ['g1'],
      resend: false,
      sendAt: '',
      document: started,
    };
    const send = vi.fn();
    const done = vi.fn(async () => null);
    await runScheduledSends({
      claim: async () => [c] as never[],
      send,
      done,
      email: vi.fn(),
      base: 'https://x.test',
    });
    expect(send).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledWith('a', 'failed', { code: 'event_started' });
  });

  it('one stuck going isn’t reported as "not sent" (some of it may have gone)', async () => {
    const { runScheduledSends } = await import('@/features/whatsapp/scheduled-sends');
    const email = vi.fn(async () => undefined);
    // the database returns only the late ones to tell (whatsapp_scheduled_expire)
    await runScheduledSends({
      claim: async () => [],
      expire: async () => [],
      send: vi.fn(),
      done: vi.fn(),
      email,
      base: 'https://x.test',
    });
    expect(email).not.toHaveBeenCalled();
  });
});

describe('statuses kept for later', () => {
  it('only a failure is kept', async () => {
    vi.resetModules();
    const rpc = vi.fn(async () => ({ data: null, error: null }));
    vi.doMock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc }) }));
    const { keepOrphan } = await import('@/features/whatsapp/statuses');
    await keepOrphan('w1', 'sent', null);
    await keepOrphan('w2', 'read', null);
    expect(rpc).not.toHaveBeenCalled();
    await keepOrphan('w3', 'failed', '131026');
    expect(rpc).toHaveBeenCalledWith('whatsapp_status_orphan_add', {
      p_wa_id: 'w3',
      p_status: 'failed',
      p_error: '131026',
    });
    vi.doUnmock('@/lib/supabase/server');
  });
});

describe('asking guests who already tapped "yes" how many are coming', () => {
  it('asks only guests invited with more than one person, with a phone, not stopped, and marks them asked', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const base = FIXTURES['wedding-he-en'];
    const doc = {
      ...base,
      event: {
        ...base.event,
        date: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10),
        rsvpDeadline: null,
      },
    };
    const guests: Record<string, object> = {
      a: { partySize: 5, phone: '+972501111111' },
      b: { partySize: 1, phone: '+972502222222' },
      c: { partySize: null, phone: '+972503333333' },
      d: { partySize: 2, phone: '+972504444444', optedOut: true },
    };
    const calls: { fn: string; args: { p_guest_id: string } }[] = [];
    const sent: { to: string; text: string }[] = [];
    const { askCount } = await import('@/features/whatsapp/replies');
    const out = await askCount(['a', 'b', 'c', 'd'], {
      rpc: (async (fn: string, args: { p_guest_id: string }) => {
        calls.push({ fn, args });
        if (fn === 'whatsapp_rsvp_guest_by_id')
          return {
            guestId: args.p_guest_id,
            name: 'מורן לוי',
            token: TOKEN,
            slug: 'x',
            language: null,
            document: doc,
            published: true,
            ...guests[args.p_guest_id],
          };
        return null;
      }) as never,
      send: async (to, m) => {
        sent.push({ to, text: m.text });
        return { ok: true as const, id: 'wamid.X' };
      },
    });
    expect(out.map((o) => o.outcome)).toEqual([
      'sent',
      'not_more_than_one',
      'not_more_than_one',
      'opted_out',
    ]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('+972501111111');
    expect(sent[0]!.text).toContain('כמה תגיעו');
    expect(sent[0]!.text).not.toContain('5');
    expect(calls.filter((c) => c.fn === 'whatsapp_count_asked').map((c) => c.args.p_guest_id)).toEqual(['a']);
  });
  it('sends the guests queued by hand once, a guest with no count only when unset_too, and keeps each outcome', async () => {
    const { FIXTURES } = await import('@/features/invitations/templates/demo');
    const base = FIXTURES['wedding-he-en'];
    const doc = {
      ...base,
      event: {
        ...base.event,
        date: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10),
        rsvpDeadline: null,
      },
    };
    const guests: Record<string, object> = {
      a: { partySize: 2, phone: '+972501111111' },
      u: { partySize: null, phone: '+972503333333' },
      n: { partySize: null, phone: '+972505555555' },
      one: { partySize: 1, phone: '+972506666666' },
    };
    const results: Record<string, string> = {};
    const sent: string[] = [];
    const { runCountAsks } = await import('@/features/whatsapp/replies');
    const total = await runCountAsks({
      rpc: (async (fn: string, args: { p_guest_id: string; p_outcome?: string }) => {
        if (fn === 'whatsapp_count_ask_claim')
          return [
            { guest_id: 'a', unset_too: false },
            { guest_id: 'u', unset_too: true },
            { guest_id: 'n', unset_too: false },
            { guest_id: 'one', unset_too: true },
          ];
        if (fn === 'whatsapp_count_ask_result') results[args.p_guest_id] = args.p_outcome!;
        if (fn === 'whatsapp_rsvp_guest_by_id')
          return {
            guestId: args.p_guest_id,
            name: 'מורן לוי',
            token: TOKEN,
            slug: 'x',
            language: null,
            document: doc,
            published: true,
            ...guests[args.p_guest_id],
          };
        return null;
      }) as never,
      send: async (to) => {
        sent.push(to);
        return { ok: true as const, id: 'wamid.X' };
      },
    });
    expect(total).toEqual({ sent: 2, skipped: 2 });
    expect(sent).toEqual(['+972501111111', '+972503333333']);
    expect(results).toEqual({ a: 'sent', u: 'sent', n: 'not_more_than_one', one: 'not_more_than_one' });
  });

  it('a failing queue never throws', async () => {
    const { runCountAsks } = await import('@/features/whatsapp/replies');
    const total = await runCountAsks({
      rpc: (async () => {
        throw new Error('db down');
      }) as never,
      send: async () => ({ ok: true as const, id: 'x' }),
    });
    expect(total).toEqual({ sent: 0, skipped: 0 });
  });
});
