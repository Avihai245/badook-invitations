import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const { allTools } = await import('@/features/agent-exec/tools');
const { inputSchemaOf } = await import('@/features/agent-exec/server/registry');
const { modelTools } = await import('@/features/agent-exec/server/prompt');
const { applyOps } = await import('@/features/agent-exec/tools/invitation');
const { TEMPLATES } = await import('@/features/invitations/templates/registry');
const { seedDocument } = await import('@/features/invitations/templates/seed-document');

describe('set_archived: the level by the state', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  const level = async (status: string | null, archived: boolean) => {
    const t = allTools.find((x) => x.name === 'set_archived')!;
    const ctx = {
      userId: 'u',
      email: null,
      actingAs: false,
      deps: { db: { get: async () => (status ? { id: ID, status } : null) } },
      base: '',
      invitationId: ID,
      now: () => 0,
      upload: async () => null,
    } as unknown as Parameters<NonNullable<typeof t.riskFor>>[0];
    return t.riskFor!(ctx, { invitationId: ID, archived });
  };
  it('archiving a published invitation takes its page down: the host confirms', async () => {
    expect(await level('published', true)).toBe('R2');
    expect(await level('draft', true)).toBe('R1');
    expect(await level('archived', false)).toBe('R1');
  });
});

describe('agent tool registry', () => {
  it('has unique names and the groups the plan asks for', () => {
    const names = allTools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of [
      'list_events',
      'list_templates',
      'create_invitation',
      'edit_invitation',
      'change_template',
      'publish_invitation',
      'list_guests',
      'import_guests_from_upload',
      'send_invitations',
      'send_message',
      'activate_message_schedule',
      'get_seating',
      'edit_seating',
      'auto_seat',
      'schedule_message',
      'cancel_scheduled_message',
      'read_seating_wishes',
      'replace_gallery_link',
      'delete_gallery',
      'get_plan',
      'get_gallery',
    ])
      expect(names).toContain(n);
  });

  it('every input is an object schema the API accepts, and none takes a user id', () => {
    for (const t of allTools) {
      const schema = inputSchemaOf(t) as {
        type: string;
        properties?: Record<string, unknown>;
        additionalProperties?: unknown;
      };
      expect(schema.type, t.name).toBe('object');
      expect(Object.keys(schema.properties ?? {}), t.name).not.toContain('userId');
      expect(Object.keys(schema.properties ?? {}), t.name).not.toContain('ownerId');
      expect(schema.additionalProperties, t.name).toBe(false);
      expect(t.name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
    }
  });

  it('event tools name the event; significant tools show a preview card', () => {
    for (const t of allTools) {
      const props = Object.keys((inputSchemaOf(t) as { properties?: object }).properties ?? {});
      if (t.event) expect(props, t.name).toContain('invitationId');
      if (t.risk === 'R2' || t.risk === 'R3') expect(t.preview, t.name).toBeTypeOf('function');
      // a level set by the state can reach R2: it needs a card too
      if (t.riskFor) expect(t.preview, t.name).toBeTypeOf('function');
    }
  });

  it('the model sees the visible tools only, each with its risk level', () => {
    const visible = modelTools(allTools, inputSchemaOf);
    expect(visible.length).toBe(allTools.filter((t) => !t.hidden).length);
    expect(visible.every((t) => /\[risk R[0-3]/.test(t.description))).toBe(true);
    expect(visible.some((t) => t.name === 'restore_draft')).toBe(false);
  });
});

describe('edit_invitation ops', () => {
  const entry = [...TEMPLATES.values()].find((t) => t.manifest.categories.includes('wedding'))!;
  const doc = seedDocument(entry.manifest, entry.defaults, {
    eventType: 'wedding',
    locales: ['he'],
    defaultLocale: 'he',
    hosts: { primary: { he: 'דנה' }, secondary: { he: 'יואב' }, parents: null },
    date: '2027-06-01',
    startTime: '19:30',
    endTime: null,
    timezone: 'Asia/Jerusalem',
  });

  it('sets a field by its path without touching the rest', () => {
    const next = applyOps(doc, [{ op: 'set', path: 'hosts.primary.he', value: 'נועה' }]);
    expect('error' in next).toBe(false);
    if ('error' in next) return;
    expect(next.hosts.primary.he).toBe('נועה');
    expect(doc.hosts.primary.he).toBe('דנה');
    expect(next.sections).toBe(doc.sections);
  });

  it('adds a section before the footer', () => {
    const next = applyOps(doc, [{ op: 'add_section', kind: 'faq' }]);
    if ('error' in next) throw new Error(next.error);
    expect(next.sections.length).toBe(doc.sections.length + 1);
    const faq = next.sections.findIndex((s) => s.type === 'faq' && !doc.sections.some((d) => d.id === s.id));
    const footer = next.sections.findIndex((s) => s.type === 'footer');
    if (footer >= 0) expect(faq).toBeLessThan(footer);
  });

  it("won't remove or move the hero and the footer", () => {
    const hero = doc.sections.findIndex((s) => s.type === 'hero');
    expect(applyOps(doc, [{ op: 'remove', path: `sections.${hero}` }])).toMatchObject({
      error: 'locked_section',
    });
    expect(applyOps(doc, [{ op: 'move', path: 'sections', from: hero, to: 2 }])).toMatchObject({
      error: 'locked_section',
    });
  });

  it('refuses inserting into something that is not a list', () => {
    expect(applyOps(doc, [{ op: 'insert', path: 'hosts', value: 1 }])).toMatchObject({
      error: 'not_an_array',
      op: 0,
    });
  });
});
