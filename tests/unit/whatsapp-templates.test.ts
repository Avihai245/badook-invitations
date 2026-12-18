import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

// The templates' names in the code (lib/whatsapp-templates.ts, docs/whatsapp-setup.md §23): every one is
// a template the platform submits to Meta, in the shape the code fills; the old variables don't change
// them unless the override says so.

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('the templates the system sends', () => {
  it('are each one the platform submits (made here or copied with a footer)', async () => {
    const { WHATSAPP_TEMPLATES } = await import('@/lib/whatsapp-templates');
    const { newTemplates, COPIED } = await import('@/features/whatsapp/meta-templates');
    const submitted = new Set([...newTemplates('h').map((t) => t.name), ...COPIED.map((c) => c.to)]);
    for (const name of Object.values(WHATSAPP_TEMPLATES)) expect(submitted, name).toContain(name);
  });

  it('come from the code even when the old variables still name the first templates', async () => {
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation');
    vi.stubEnv('INVITES_WHATSAPP_REMINDER_TEMPLATE', 'badook_rsvp_reminder');
    vi.stubEnv('INVITES_WHATSAPP_TABLE_TEMPLATE', '');
    const { serverEnv } = await import('@/lib/env');
    const env = serverEnv();
    expect(env.INVITES_WHATSAPP_TEMPLATE).toBe('badook_invitation_text_v2');
    expect(env.INVITES_WHATSAPP_REMINDER_TEMPLATE).toBe('badook_rsvp_reminder_v2');
    expect(env.INVITES_WHATSAPP_TABLE_TEMPLATE).toBe('badook_table_v2');
    expect(env.INVITES_WHATSAPP_DELIVERY_TEMPLATE).toBe('badook_delivery_report');
  });

  it('the invitation: its link and three answers, no picture; the reminder: its link and three answers', async () => {
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation');
    const s = await import('@/features/whatsapp/sender');
    expect(s.buttonKinds()).toEqual(['invitation', 'reminder']);
    expect(s.invitationPicture()).toBe(false);
    const { newTemplates } = await import('@/features/whatsapp/meta-templates');
    const t = newTemplates('h').find((x) => x.name === 'badook_invitation_text_v2' && x.language === 'he')!;
    const body = (t.components as { type: string; text?: string; buttons?: unknown[] }[]).find(
      (c) => c.type === 'BODY',
    )!;
    // five values: the guest, the hosts, the event, the date, the guest's link
    expect(body.text!.match(/\{\{\d\}\}/g)!.sort()).toEqual(['{{1}}', '{{2}}', '{{3}}', '{{4}}', '{{5}}']);
    const { messageParams } = await import('@/features/whatsapp/catalog');
    const v = { hosts: 'h', event: 'e', date: 'd', when: '', phrase: '', link: 'l' };
    expect(messageParams('invitation', 'g', v)).toHaveLength(5);
  });

  it('the override: the variables name them (the end-to-end checks, an emergency)', async () => {
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATES_FROM_ENV', 'on');
    vi.stubEnv('INVITES_WHATSAPP_TEMPLATE', 'badook_invitation');
    const { serverEnv } = await import('@/lib/env');
    expect(serverEnv().INVITES_WHATSAPP_TEMPLATE).toBe('badook_invitation');
    expect(serverEnv().INVITES_WHATSAPP_EVENT_TEMPLATE).toBe('');
  });
});
