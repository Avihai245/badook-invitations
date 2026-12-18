import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

describe('runTemplateSubmits', () => {
  it('submits each queued name in every language it is built in, skipping what Meta already holds', async () => {
    const { runTemplateSubmits } = await import('@/features/whatsapp/template-submit');
    const results: Record<string, unknown> = {};
    const posted: { path: string; name: string; language: string }[] = [];
    const out = await runTemplateSubmits({
      rpc: (async (fn: string, args: { p_name?: string; p_result?: unknown }) => {
        if (fn === 'whatsapp_template_submit_claim')
          return ['badook_invitation_link', 'badook_rsvp_reminder_link', 'badook_invitation_v2'];
        if (fn === 'whatsapp_template_submit_result') results[args.p_name!] = args.p_result;
        return null;
      }) as never,
      call: async (path, init) => {
        if (!init) return { http: 200, json: { data: [{ name: 'badook_invitation_link', language: 'en' }] } };
        const t = init.json as { name: string; language: string };
        posted.push({ path, name: t.name, language: t.language });
        return { http: 200, json: { id: '1', status: 'PENDING' } };
      },
      account: () => '2953494611715853',
    });
    expect(posted.every((p) => p.path === '2953494611715853/message_templates')).toBe(true);
    expect(posted.map((p) => `${p.name}/${p.language}`).sort()).toEqual(
      expect.arrayContaining([
        'badook_invitation_link/he',
        'badook_rsvp_reminder_link/he',
        'badook_rsvp_reminder_link/en',
      ]),
    );
    expect(posted.some((p) => p.name === 'badook_invitation_link' && p.language === 'en')).toBe(false);
    expect(posted.some((p) => p.name === 'badook_invitation_v2')).toBe(false);
    expect(out.submitted).toBe(posted.length);
    expect(results['badook_invitation_v2']).toEqual({
      error: 'not a template the code builds without a picture',
    });
    expect((results['badook_invitation_link'] as { results: unknown[] }).results.length).toBeGreaterThan(0);
  });

  it('never throws and submits nothing without the account', async () => {
    const { runTemplateSubmits } = await import('@/features/whatsapp/template-submit');
    const call = vi.fn();
    const out = await runTemplateSubmits({
      rpc: (async (fn: string) =>
        fn === 'whatsapp_template_submit_claim' ? ['badook_invitation_link'] : null) as never,
      call,
      account: () => '',
    });
    expect(out.submitted).toBe(0);
    expect(call).not.toHaveBeenCalled();
    const thrown = await runTemplateSubmits({
      rpc: (async () => {
        throw new Error('db');
      }) as never,
      call,
      account: () => '1',
    });
    expect(thrown.submitted).toBe(0);
  });
});
