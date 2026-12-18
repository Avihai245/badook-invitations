import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostAlbumView } from '@/features/album/types';
import type { HostDeps } from '@/features/invitations/server/host-api';
import type { HostGalleryView } from '@/features/live-gallery/server/host-api';

vi.mock('server-only', () => ({}));

const m = vi.hoisted(() => ({
  GALLERY_DEPS: { gallery: true },
  ALBUM_DEPS: { album: true },
  FLAG_DEPS: { flags: true },
  getGallery: vi.fn(),
  turnOn: vi.fn(),
  updateSettings: vi.fn(),
  listItems: vi.fn(),
  moderateItems: vi.fn(),
  rotateLink: vi.fn(),
  deleteGallery: vi.fn(),
  rotateAlbum: vi.fn(),
  getAlbum: vi.fn(),
  updateAlbum: vi.fn(),
  getEventFeatures: vi.fn(),
  setEventFeature: vi.fn(),
}));
vi.mock('@/features/live-gallery/server/host-api', () => ({
  getGallery: m.getGallery,
  turnOn: m.turnOn,
  updateSettings: m.updateSettings,
  listItems: m.listItems,
  moderateItems: m.moderateItems,
  rotateLink: m.rotateLink,
  deleteGallery: m.deleteGallery,
}));
vi.mock('@/features/live-gallery/server/deps', () => ({ hostGalleryDeps: () => m.GALLERY_DEPS }));
vi.mock('@/features/album/server/api', () => ({
  getAlbum: m.getAlbum,
  updateAlbum: m.updateAlbum,
  rotateAlbum: m.rotateAlbum,
}));
vi.mock('@/features/album/server/deps', () => ({ albumDeps: () => m.ALBUM_DEPS }));
vi.mock('@/features/flags/api', () => ({
  getEventFeatures: m.getEventFeatures,
  setEventFeature: m.setEventFeature,
}));
vi.mock('@/features/flags/server', () => ({ flagDeps: m.FLAG_DEPS }));

const { galleryTools } = await import('@/features/agent-exec/tools/gallery');
const { inputSchemaOf } = await import('@/features/agent-exec/server/registry');
import type { ToolContext, ToolDef } from '@/features/agent-exec/server/registry';

const USER = '22222222-2222-4222-8222-222222222222';
const EVENT = '11111111-1111-4111-8111-111111111111';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BASE = 'https://example.test';
const NOW = Date.parse('2027-06-01T10:00:00Z');

const tool = (name: string): ToolDef => {
  const t = galleryTools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};
const ctx = (): ToolContext => ({
  userId: USER,
  email: null,
  actingAs: false,
  deps: {} as HostDeps,
  base: BASE,
  invitationId: EVENT,
  now: () => NOW,
  upload: async () => null,
});
const ok = (body: Record<string, unknown> = {}) => ({ status: 200, body: { ok: true, ...body } });

const feature = (on: boolean) => ({ on, why: on ? null : 'plan', package: 'premium', plan: 'pro' });
const galleryView = (
  over: Partial<NonNullable<HostGalleryView['gallery']>> | null = {},
  liveOn = true,
): HostGalleryView =>
  ({
    id: EVENT,
    slug: 's',
    timezone: 'Asia/Jerusalem',
    features: {
      live_gallery: feature(liveOn),
      projector: feature(false),
      gallery_ai: feature(true),
      auto_reel: feature(false),
    },
    gallery:
      over === null
        ? null
        : {
            enabled: true,
            mode: 'instant',
            paused: false,
            opensAt: null,
            closesAt: null,
            hasCode: false,
            state: 'open',
            uploadUrl: `${BASE}/e/s/upload?t=x`,
            qr: { svg: '<svg/>', png: 'data:png' },
            projectorUrl: null,
            realtime: { channel: 'c' },
            ...over,
          },
    counts: {
      total: 10,
      published: 8,
      pending: 2,
      hidden: 0,
      rejected: 0,
      uploading: 0,
      images: 9,
      videos: 1,
      uploaders: 4,
      bytes: 1,
    },
  }) as unknown as HostGalleryView;

const albumView = (over: Partial<NonNullable<HostAlbumView['album']>> = {}, on = true): HostAlbumView =>
  ({
    id: EVENT,
    slug: 's',
    feature: feature(on),
    gallery: true,
    album: {
      enabled: true,
      state: 'soon',
      opensAt: '2027-06-18T06:00:00.000Z',
      custom: false,
      title: { he: 'תודה' },
      message: {},
      coverItemId: null,
      hiddenItems: [A],
      showVideos: true,
      chapters: true,
      url: `${BASE}/e/s/album?a=x`,
      qr: null,
      ...over,
    },
    counts: { images: 9, videos: 1 },
    event: {
      eventType: 'wedding',
      date: '2027-06-17',
      locales: ['he'],
      defaultLocale: 'he',
      names: {},
      phrase: {},
    },
  }) as unknown as HostAlbumView;

const allWrites = () =>
  [
    m.turnOn,
    m.updateSettings,
    m.moderateItems,
    m.updateAlbum,
    m.setEventFeature,
    m.rotateLink,
    m.deleteGallery,
    m.rotateAlbum,
  ].flatMap((f) => f.mock.calls);

beforeEach(() => {
  vi.clearAllMocks();
  m.getGallery.mockResolvedValue(ok({ view: galleryView() }));
  m.getAlbum.mockResolvedValue(ok({ view: albumView() }));
});

describe('gallery tools: definitions', () => {
  it('has the expected tools and risk levels', () => {
    const risks = Object.fromEntries(galleryTools.map((t) => [t.name, t.risk]));
    expect(risks).toEqual({
      get_gallery: 'R0',
      turn_on_gallery: 'R2',
      update_gallery_settings: 'R1',
      restore_gallery_settings: 'R1',
      list_gallery_items: 'R0',
      moderate_gallery_items: 'R2',
      replace_gallery_link: 'R2',
      delete_gallery: 'R2',
      get_album: 'R0',
      update_album: 'R1',
      restore_album: 'R1',
      get_event_features: 'R0',
      set_event_feature: 'R1',
    });
    for (const t of galleryTools) {
      expect(t.group).toBe('gallery');
      expect(t.event).toBe(true);
      expect(() => inputSchemaOf(t)).not.toThrow();
      if (t.risk === 'R2') expect(typeof t.preview).toBe('function');
    }
    expect(tool('restore_gallery_settings').hidden).toBe(true);
    expect(tool('restore_album').hidden).toBe(true);
    expect(tool('list_gallery_items').untrusted).toBe(true);
  });

  it('rejects bad input', () => {
    const s = tool('update_gallery_settings').input;
    expect(s.safeParse({ invitationId: EVENT, mode: 'approval' }).success).toBe(true);
    expect(s.safeParse({ invitationId: EVENT, mode: 'auto' }).success).toBe(false);
    expect(s.safeParse({ invitationId: EVENT, opensAt: '2027-06-17' }).success).toBe(false);
    expect(s.safeParse({ invitationId: EVENT, accessCode: null }).success).toBe(false);
    expect(s.safeParse({ invitationId: EVENT, userId: USER }).success).toBe(false);
    const mod = tool('moderate_gallery_items').input;
    expect(mod.safeParse({ invitationId: EVENT, action: 'delete', ids: [] }).success).toBe(false);
    expect(mod.safeParse({ invitationId: EVENT, action: 'burn', ids: [A] }).success).toBe(false);
    expect(tool('update_album').input.safeParse({ invitationId: EVENT, title: { xx: 'x' } }).success).toBe(
      false,
    );
    const f = tool('set_event_feature').input;
    expect(f.safeParse({ invitationId: EVENT, feature: 'album', on: false }).success).toBe(true);
    // face search is never switched from the chat
    expect(f.safeParse({ invitationId: EVENT, feature: 'face_albums', on: true }).success).toBe(false);
  });
});

describe('the gallery', () => {
  it('get_gallery reads as the session user with the request base, without QR images', async () => {
    const out = await tool('get_gallery').run(ctx(), { invitationId: EVENT });
    expect(m.getGallery).toHaveBeenCalledWith(USER, EVENT, BASE, m.GALLERY_DEPS);
    expect(out).toMatchObject({
      ok: true,
      data: {
        feature: { on: true },
        gallery: { enabled: true, state: 'open', uploadUrl: `${BASE}/e/s/upload?t=x` },
        counts: { published: 8, pending: 2 },
      },
    });
    expect(JSON.stringify(out)).not.toContain('<svg');
  });

  it('get_gallery passes not_found through', async () => {
    m.getGallery.mockResolvedValue({ status: 404, body: { ok: false, code: 'not_found' } });
    expect(await tool('get_gallery').run(ctx(), { invitationId: EVENT })).toMatchObject({
      ok: false,
      error: 'not_found',
    });
  });

  it('turn_on_gallery previews who can upload, without turning anything on', async () => {
    m.getGallery.mockResolvedValue(ok({ view: galleryView(null) }));
    const card = await tool('turn_on_gallery').preview!(ctx(), { invitationId: EVENT });
    expect(card).toMatchObject({ title: 'פתיחת הגלריה לאורחים' });
    const lines = (card as { lines: { label: string; value: string }[] }).lines;
    expect(lines.find((l) => l.label === 'מי יכול להעלות')?.value).toContain('הקישור');
    expect(allWrites()).toHaveLength(0);
  });

  it('turn_on_gallery preview refuses when the plan has no gallery or it is on', async () => {
    m.getGallery.mockResolvedValue(ok({ view: galleryView(null, false) }));
    expect(await tool('turn_on_gallery').preview!(ctx(), { invitationId: EVENT })).toMatchObject({
      error: 'feature_off',
    });
    m.getGallery.mockResolvedValue(ok({ view: galleryView() }));
    expect(await tool('turn_on_gallery').preview!(ctx(), { invitationId: EVENT })).toMatchObject({
      error: 'already_on',
    });
  });

  it('turn_on_gallery runs turnOn and maps a plan refusal to feature_off', async () => {
    m.turnOn.mockResolvedValue(ok({ view: galleryView() }));
    expect(await tool('turn_on_gallery').run(ctx(), { invitationId: EVENT })).toMatchObject({ ok: true });
    expect(m.turnOn).toHaveBeenCalledWith(USER, EVENT, BASE, m.GALLERY_DEPS);
    m.turnOn.mockResolvedValue({ status: 402, body: { ok: false, code: 'plan', package: 'premium' } });
    expect(await tool('turn_on_gallery').run(ctx(), { invitationId: EVENT })).toMatchObject({
      ok: false,
      error: 'feature_off',
    });
  });

  it('update_gallery_settings sends only the fields given and undoes to the previous settings', async () => {
    m.getGallery.mockResolvedValue(
      ok({ view: galleryView({ mode: 'instant', paused: false, hasCode: false }) }),
    );
    m.updateSettings.mockResolvedValue(ok({ view: galleryView({ mode: 'approval', hasCode: true }) }));
    const out = await tool('update_gallery_settings').run(ctx(), {
      invitationId: EVENT,
      mode: 'approval',
      accessCode: '1234',
    });
    expect(m.updateSettings).toHaveBeenCalledWith(
      USER,
      EVENT,
      { mode: 'approval', accessCode: '1234' },
      BASE,
      m.GALLERY_DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      undo: {
        tool: 'restore_gallery_settings',
        input: { invitationId: EVENT, mode: 'instant', removeAccessCode: true },
      },
    });
    if (out.ok) expect(tool('restore_gallery_settings').input.safeParse(out.undo!.input).success).toBe(true);
  });

  it('update_gallery_settings does not turn the gallery on, and needs a change', async () => {
    m.getGallery.mockResolvedValue(ok({ view: galleryView({ enabled: false }) }));
    expect(
      await tool('update_gallery_settings').run(ctx(), { invitationId: EVENT, enabled: true }),
    ).toMatchObject({ ok: false, error: 'needs_confirmation' });
    expect(await tool('update_gallery_settings').run(ctx(), { invitationId: EVENT })).toMatchObject({
      ok: false,
      error: 'invalid',
    });
    expect(allWrites()).toHaveLength(0);
  });

  it('restore_gallery_settings writes the previous settings back (a removed code as null)', async () => {
    m.updateSettings.mockResolvedValue(ok({ view: galleryView() }));
    await tool('restore_gallery_settings').run(ctx(), {
      invitationId: EVENT,
      enabled: true,
      removeAccessCode: true,
    });
    expect(m.updateSettings).toHaveBeenCalledWith(
      USER,
      EVENT,
      { enabled: true, accessCode: null },
      BASE,
      m.GALLERY_DEPS,
    );
  });

  it('list_gallery_items pages through the items compactly', async () => {
    m.listItems.mockResolvedValue(
      ok({
        items: [
          {
            id: A,
            kind: 'image',
            status: 'pending',
            reason: null,
            createdAt: '2027-06-17T20:00:00Z',
            guestName: 'דנה',
            thumb: 'https://signed',
          },
        ],
        next: null,
      }),
    );
    const out = await tool('list_gallery_items').run(ctx(), { invitationId: EVENT, status: 'pending' });
    expect(m.listItems).toHaveBeenCalledWith(USER, EVENT, { status: 'pending' }, m.GALLERY_DEPS);
    expect(out).toMatchObject({
      ok: true,
      data: { items: [{ id: A, kind: 'image', status: 'pending', from: 'דנה' }], next: null },
    });
    expect(JSON.stringify(out)).not.toContain('signed');
  });

  it('moderate_gallery_items previews counts without writing, then moderates the unique ids', async () => {
    const card = await tool('moderate_gallery_items').preview!(ctx(), {
      invitationId: EVENT,
      action: 'delete',
      ids: [A, B, A],
    });
    expect(card).toMatchObject({ lines: expect.arrayContaining([{ label: 'כמה', value: '2' }]) });
    expect(allWrites()).toHaveLength(0);
    m.moderateItems.mockResolvedValue(ok({ count: 2, ids: [A, B] }));
    const out = await tool('moderate_gallery_items').run(ctx(), {
      invitationId: EVENT,
      action: 'delete',
      ids: [A, B, A],
    });
    expect(m.moderateItems).toHaveBeenCalledWith(
      USER,
      EVENT,
      { action: 'delete', ids: [A, B] },
      m.GALLERY_DEPS,
    );
    expect(out).toMatchObject({ ok: true, data: { count: 2 } });
  });

  it('moderate_gallery_items preview refuses when there is no gallery', async () => {
    m.getGallery.mockResolvedValue(ok({ view: galleryView(null) }));
    expect(
      await tool('moderate_gallery_items').preview!(ctx(), { invitationId: EVENT, action: 'hide', ids: [A] }),
    ).toMatchObject({ error: 'no_gallery' });
  });
});

describe('a new link, the gallery deleted', () => {
  const preview = (name: string, input: unknown) => tool(name).preview!(ctx(), tool(name).input.parse(input));
  const run = (name: string, input: unknown) => tool(name).run(ctx(), tool(name).input.parse(input));

  it('replace_gallery_link warns that the old QR stops working, and writes nothing in the preview', async () => {
    const card = (await preview('replace_gallery_link', { invitationId: EVENT, which: 'upload' })) as {
      title: string;
      lines: { value: string }[];
    };
    expect(card.title).toContain('קישור ההעלאה');
    expect(card.lines.map((l) => l.value).join(' ')).toContain('QR');
    expect(allWrites()).toEqual([]);
  });

  it('replace_gallery_link rotates the gallery link or the album link as the session user', async () => {
    m.rotateLink.mockResolvedValue(ok({ view: galleryView({ uploadUrl: `${BASE}/e/s/upload?t=new` }) }));
    const out = await run('replace_gallery_link', { invitationId: EVENT, which: 'upload' });
    expect(m.rotateLink).toHaveBeenCalledWith(USER, EVENT, { which: 'upload' }, BASE, m.GALLERY_DEPS);
    expect(out).toMatchObject({ ok: true, data: { gallery: { uploadUrl: `${BASE}/e/s/upload?t=new` } } });

    m.rotateAlbum.mockResolvedValue(ok({ view: albumView() }));
    expect(await run('replace_gallery_link', { invitationId: EVENT, which: 'album' })).toMatchObject({
      ok: true,
    });
    expect(m.rotateAlbum).toHaveBeenCalledWith(USER, EVENT, BASE, m.ALBUM_DEPS);
  });

  it('replace_gallery_link refuses without a gallery', async () => {
    m.getGallery.mockResolvedValue(ok({ view: galleryView(null) }));
    expect(await preview('replace_gallery_link', { invitationId: EVENT, which: 'projector' })).toMatchObject({
      error: 'no_gallery',
    });
  });

  it('delete_gallery lists what goes, then deletes as the session user', async () => {
    const card = (await preview('delete_gallery', { invitationId: EVENT })) as { lines: { value: string }[] };
    expect(card.lines[0]!.value).toContain('10');
    expect(card.lines.map((l) => l.value).join(' ')).toContain('אי אפשר לשחזר');
    expect(allWrites()).toEqual([]);
    m.deleteGallery.mockResolvedValue(ok({}));
    expect(await run('delete_gallery', { invitationId: EVENT })).toMatchObject({
      ok: true,
      data: { deleted: true },
    });
    expect(m.deleteGallery).toHaveBeenCalledWith(USER, EVENT, m.GALLERY_DEPS);
  });
});

describe('the album', () => {
  it('get_album reads as the session user', async () => {
    const out = await tool('get_album').run(ctx(), { invitationId: EVENT });
    expect(m.getAlbum).toHaveBeenCalledWith(USER, EVENT, BASE, m.ALBUM_DEPS);
    expect(out).toMatchObject({
      ok: true,
      data: { feature: { on: true }, album: { state: 'soon', hiddenItems: 1, title: { he: 'תודה' } } },
    });
  });

  it('update_album writes the change and an undo with the previous settings', async () => {
    m.updateAlbum.mockResolvedValue(ok({ view: albumView({ title: { he: 'תודה רבה' }, chapters: false }) }));
    const out = await tool('update_album').run(ctx(), {
      invitationId: EVENT,
      title: { he: 'תודה רבה' },
      chapters: false,
      opensAt: '2027-06-20T10:00:00+03:00',
    });
    expect(m.updateAlbum).toHaveBeenCalledWith(
      USER,
      EVENT,
      { title: { he: 'תודה רבה' }, chapters: false, opensAt: '2027-06-20T10:00:00+03:00' },
      BASE,
      m.ALBUM_DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      undo: {
        tool: 'restore_album',
        input: { invitationId: EVENT, title: { he: 'תודה' }, chapters: true, opensAt: null },
      },
    });
    if (out.ok) expect(tool('restore_album').input.safeParse(out.undo!.input).success).toBe(true);
  });

  it('update_album leaves opening it now to the host, and answers feature_off without the feature', async () => {
    m.getAlbum.mockResolvedValue(ok({ view: albumView({ enabled: false }) }));
    expect(await tool('update_album').run(ctx(), { invitationId: EVENT, enabled: true })).toMatchObject({
      ok: false,
      error: 'needs_host',
    });
    m.getAlbum.mockResolvedValue(ok({ view: albumView() }));
    expect(
      await tool('update_album').run(ctx(), { invitationId: EVENT, opensAt: '2027-05-01T10:00:00Z' }),
    ).toMatchObject({ ok: false, error: 'needs_host' });
    m.getAlbum.mockResolvedValue(ok({ view: albumView({}, false) }));
    expect(await tool('update_album').run(ctx(), { invitationId: EVENT, chapters: false })).toMatchObject({
      ok: false,
      error: 'feature_off',
    });
    expect(allWrites()).toHaveLength(0);
  });

  it('restore_album writes back, including turning it on again', async () => {
    m.updateAlbum.mockResolvedValue(ok({ view: albumView() }));
    await tool('restore_album').run(ctx(), { invitationId: EVENT, enabled: true });
    expect(m.updateAlbum).toHaveBeenCalledWith(USER, EVENT, { enabled: true }, BASE, m.ALBUM_DEPS);
  });
});

describe("the event's features", () => {
  const items = (offs: string[] = []) =>
    ['album', 'live_gallery', 'planning'].map((f) => ({
      feature: f,
      on: !offs.includes(f),
      why: offs.includes(f) ? 'switched_off' : null,
      package: 'premium',
    }));

  it('get_event_features reads as the session user', async () => {
    m.getEventFeatures.mockResolvedValue(ok({ features: [], items: items(['album']) }));
    const out = await tool('get_event_features').run(ctx(), { invitationId: EVENT });
    expect(m.getEventFeatures).toHaveBeenCalledWith(USER, EVENT, m.FLAG_DEPS);
    expect(out).toMatchObject({
      ok: true,
      data: {
        features: expect.arrayContaining([
          { feature: 'album', on: false, why: 'switched_off', package: 'premium' },
        ]),
      },
    });
  });

  it('set_event_feature switches it and undoes to the opposite', async () => {
    m.getEventFeatures.mockResolvedValue(ok({ items: items() }));
    m.setEventFeature.mockResolvedValue(ok({ items: items(['album']) }));
    const out = await tool('set_event_feature').run(ctx(), {
      invitationId: EVENT,
      feature: 'album',
      on: false,
    });
    expect(m.setEventFeature).toHaveBeenCalledWith(USER, EVENT, { feature: 'album', off: true }, m.FLAG_DEPS);
    expect(out).toMatchObject({
      ok: true,
      data: { feature: 'album', on: false },
      undo: { tool: 'set_event_feature', input: { invitationId: EVENT, feature: 'album', on: true } },
    });
  });

  it('set_event_feature offers no undo when nothing changed, and marks planning as changed', async () => {
    m.getEventFeatures.mockResolvedValue(ok({ items: items() }));
    m.setEventFeature.mockResolvedValue(ok({ items: items() }));
    const out = await tool('set_event_feature').run(ctx(), {
      invitationId: EVENT,
      feature: 'planning',
      on: true,
    });
    expect(out).toMatchObject({ ok: true, changed: ['planning'] });
    expect(out.ok && out.undo).toBeFalsy();
  });

  it('set_event_feature passes not_found through without writing', async () => {
    m.getEventFeatures.mockResolvedValue({ status: 404, body: { ok: false, code: 'not_found' } });
    expect(
      await tool('set_event_feature').run(ctx(), { invitationId: EVENT, feature: 'album', on: false }),
    ).toMatchObject({ ok: false, error: 'not_found' });
    expect(m.setEventFeature).not.toHaveBeenCalled();
  });
});
