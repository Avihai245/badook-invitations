import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc: vi.fn() }) }));

// The hardened WhatsApp pieces in TypeScript (docs/whatsapp-setup.md §22): which stage may still run
// (the event started / hasn't ended), which templates have the answer buttons (by their names), the
// values each template takes, and the words the preview shows before the buttons are approved.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const doc = async () => {
  const { worldDocument } = await import('@/features/invitations/dev/longer-demo');
  return worldDocument('sahar-bordeaux');
};

describe('a stage that can no longer run', () => {
  it('the messages before the event stop when it starts; the thank-you waits for its end', async () => {
    const { stageBlock } = await import('@/features/whatsapp/hub');
    const { eventRange } = await import('@/features/invitations/lib/dates');
    const d = await doc();
    const { start, end } = eventRange(d);
    const before = start.getTime() - 60_000;
    const during = start.getTime() + 60_000;
    const after = end.getTime() + 60_000;
    for (const m of ['invitation', 'reminder', 'event_reminder'] as const) {
      expect(stageBlock({ message: m, document: d }, before)).toBeNull();
      expect(stageBlock({ message: m, document: d }, during)).toBe('event_started');
    }
    for (const m of ['thanks', 'album'] as const) {
      expect(stageBlock({ message: m, document: d }, during)).toBe('before_event_end');
      expect(stageBlock({ message: m, document: d }, after)).toBeNull();
    }
    // news about the event can go any time
    expect(stageBlock({ message: 'event_update', document: d }, during)).toBeNull();
    // a document that can't be read blocks nothing (the run decides)
    expect(stageBlock({ message: 'invitation', document: { nope: 1 } }, during)).toBeNull();
  });
});

describe('the templates with the answer buttons', () => {
  it('are known by their names (…_v2), whatever else is set', async () => {
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATES_FROM_ENV', 'on');
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation');
    vi.stubEnv('INVITES_WHATSAPP_REMINDER_TEMPLATE', 'badook_rsvp_reminder_v2');
    vi.stubEnv('INVITES_WHATSAPP_RSVP_BUTTONS', 'off');
    const { buttonKinds } = await import('@/features/whatsapp/sender');
    expect(buttonKinds()).toEqual(['reminder']);
    vi.resetModules();
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation_v2');
    const again = await import('@/features/whatsapp/sender');
    expect(again.buttonKinds()).toEqual(['invitation', 'reminder']);
  });

  it('take the guest’s link as a fifth value; the first templates take four', async () => {
    const { messageParams } = await import('@/features/whatsapp/catalog');
    const v = { hosts: 'נועה ואיתי', event: 'לחתונה', date: '1.1.2027', when: '', phrase: '' };
    expect(messageParams('invitation', 'דנה', v)).toHaveLength(4);
    expect(messageParams('invitation', 'דנה', { ...v, link: 'noa?g=x' })).toEqual([
      'דנה',
      'נועה ואיתי',
      'לחתונה',
      '1.1.2027',
      'noa?g=x',
    ]);
    expect(messageParams('reminder', 'דנה', { ...v, link: 'noa?g=x' })).toHaveLength(5);
  });

  it('the preview shows the words the guest will get: the first ones until the buttons are in use', async () => {
    const { renderMessage } = await import('@/features/whatsapp/catalog');
    const v = { hosts: 'נועה ואיתי', event: 'לחתונה', date: '1.1.2027', when: '', phrase: '', link: 'noa' };
    const withButtons = renderMessage('invitation', 'he', 'דנה', v, true);
    const before = renderMessage('invitation', 'he', 'דנה', v, false);
    expect(withButtons.replies).toHaveLength(3);
    expect(before.replies).toBeUndefined();
    expect(before.body).not.toEqual(withButtons.body);
    expect(before.body).toContain('דנה');
    // the messages without buttons are the same either way
    expect(renderMessage('event_reminder', 'he', 'דנה', v, false)).toEqual(
      renderMessage('event_reminder', 'he', 'דנה', v, true),
    );
  });
});

describe('a message for before the event that waited out the night or Shabbat', () => {
  it('isn’t sent once the event started — a try a day later, or a sequence’s message', async () => {
    const { tooLate } = await import('@/features/whatsapp/sender');
    const { eventRange } = await import('@/features/invitations/lib/dates');
    const d = await doc();
    const after = eventRange(d).start.getTime() + 60_000;
    const before = eventRange(d).start.getTime() - 60_000;
    expect(tooLate(undefined, d, after)).toBe(false); // a send now by the host: theirs to decide
    expect(tooLate(true, d, after)).toBe(true);
    expect(tooLate(true, d, before)).toBe(false);
  });
});

describe('the invitation without the picture (badook_invitation_text_v2)', () => {
  it('is the same words, link and three answers, with no header', async () => {
    const { newTemplates } = await import('@/features/whatsapp/meta-templates');
    const all = newTemplates('handle');
    for (const lang of ['he', 'en']) {
      const withPic = all.find((t) => t.name === 'badook_invitation_v2' && t.language === lang)!;
      const text = all.find((t) => t.name === 'badook_invitation_text_v2' && t.language === lang)!;
      expect(text.components).toEqual(
        (withPic.components as { type: string }[]).filter((c) => c.type !== 'HEADER'),
      );
      expect((text.components as { type: string }[]).some((c) => c.type === 'HEADER')).toBe(false);
    }
  });

  it('sends the answer buttons and no picture; the picture template keeps its picture', async () => {
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATES_FROM_ENV', 'on');
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation_text_v2');
    const a = await import('@/features/whatsapp/sender');
    expect(a.buttonKinds()).toContain('invitation');
    expect(a.invitationPicture()).toBe(false);
    const out = a.rsvpButtons('invitation', 'noa', 'tok', a.invitationPicture());
    expect(out.quickReplies).toHaveLength(3);
    expect(out.headerImage).toBeUndefined();
    vi.resetModules();
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation_v2');
    const b = await import('@/features/whatsapp/sender');
    expect(b.invitationPicture()).toBe(true);
    expect(b.rsvpButtons('invitation', 'noa', 'tok', b.invitationPicture()).headerImage).toContain(
      '/i/noa/opengraph-image',
    );
  });
});
