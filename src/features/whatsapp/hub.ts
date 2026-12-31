import 'server-only';
import { z } from 'zod';
import { albumNoticesDb } from '@/features/album/server/notices-db';
import { albumTemplateReady, processAlbumNoticeQueue } from '@/features/album/server/notify';
import { accountDb, isAdminEmail, loadAccount } from '@/features/billing/server/account';
import type { PlanId } from '@/features/billing/plans';
import { effectiveFeatures, whyOff } from '@/features/flags/features';
import { featureInput } from '@/features/flags/server';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import { safeMigrateDocument } from '@/features/invitations/contracts/migrate';
import { eventRange, zonedTimeToUtc } from '@/features/invitations/lib/dates';
import { hostLanguageOf } from '@/features/invitations/lib/locales';
import { sendEmail } from '@/features/invitations/server/email';
import type { ApiResult } from '@/features/invitations/server/host-api';
import { hostDb, isUuid } from '@/features/invitations/server/host-db';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { getSessionUser } from '@/lib/supabase/session';
import { sendInvitations } from './api';
import { MESSAGE_KINDS, asksReply, type EventValues, type MessageKind } from './catalog';
import { cloudApiConfigured } from './cloud-api';
import { rsvpOffer } from '@/features/invitations/server/rsvp-access';
import { approvedKinds, eventValues, noticesDb, processNotices } from './notices';
import {
  AUDIENCES,
  isPreset,
  kindOfKey,
  PRESET_STAGES,
  stageAllowed,
  STAGE_KINDS,
  validateSchedule,
  zonedParts,
  type Audience,
  type Preset,
  type StageDraft,
  type StageKind,
  type StageStatus,
} from './schedule';
import {
  buttonKinds,
  configuredTemplateLanguages,
  invitationPicture,
  processQueue,
  whatsappDb,
} from './sender';
import { ogVersion } from '@/features/invitations/server/og-image';
import { scheduledDb, type ScheduledSend } from './scheduled-db';
import { alertStage } from './stage-alerts';

/**
 * The guests' WhatsApp section on the server: its state (the sequence, its stages and what became of
 * their messages, every message sent, what this deployment and the host's plan allow), saving and
 * turning on a sequence (checked here exactly as the screen checks it: schedule.ts), sending any of
 * the approved messages now to chosen guests, and the job that runs the stages whose time has come.
 * Every call checks the event is the user's (and every database function checks it again).
 */

const ok = <T>(body: T, status = 200): ApiResult<T> => ({ status, body });
const fail = (status: number, code: string, extra: Record<string, unknown> = {}): ApiResult => ({
  status,
  body: { ok: false, code, ...extra },
});

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** A stored stage, as whatsapp_hub_state returns it. */
export interface StoredStage {
  id: string;
  key: string;
  kind: StageKind;
  message: MessageKind;
  audience: Audience;
  label: string | null;
  sendAt: string;
  enabled: boolean;
  status: StageStatus;
  ranAt: string | null;
  outcome: {
    ok: boolean;
    code?: string;
    queued?: number;
    needed?: number;
    balance?: number;
    fallback?: string;
    skipped?: Record<string, number>;
    /** a follow-up's extra invitations (to who hadn't got it) */
    invitations?: { ok: boolean; code?: string; queued?: number };
  } | null;
  /** its messages by status (queued, sent, delivered, read, failed, skipped) */
  stats: Record<string, number>;
}

/** One message of any kind, the newest first. */
export interface HistoryRow {
  id: string;
  kind: MessageKind;
  guestId: string | null;
  name: string | null;
  status: string;
  error: string | null;
  at: string;
  stageId: string | null;
  /** Meta held it back (its per-person cap): it goes again at this time */
  retryAt?: string | null;
  /** the guest's phone and personal token (the host sends it from their own WhatsApp) */
  phone?: string | null;
  token?: string | null;
}

/** A guest's message to the system's number (a typed message, a tapped answer, a photo…). */
export interface ReplyRow {
  id: string;
  guestId: string | null;
  name: string | null;
  phone: string;
  kind: 'text' | 'button' | 'other';
  body: string | null;
  at: string;
}

export type ScheduleStatus = 'draft' | 'active' | 'paused' | 'canceled';

interface HubState {
  schedule: {
    preset: Preset;
    status: ScheduleStatus;
    consentAt: string | null;
    activatedAt: string | null;
    updatedAt: string;
  } | null;
  stages: StoredStage[];
  album: boolean;
  checkins: boolean;
  history: HistoryRow[];
  replies?: ReplyRow[];
  /** guests who tapped "not sure yet" and haven't answered */
  maybe?: string[];
}

export const hubDb = {
  state: (id: string, ownerId: string, limit = 200) =>
    rpc<HubState | null>('whatsapp_hub_state', { p_id: id, p_owner: ownerId, p_limit: limit }),
  save: (
    id: string,
    ownerId: string,
    preset: Preset,
    status: ScheduleStatus | null,
    stages: unknown[] | null,
    consent: boolean,
  ) =>
    rpc<HubState | null>('whatsapp_schedule_save', {
      p_id: id,
      p_owner: ownerId,
      p_preset: preset,
      p_status: status,
      p_stages: stages,
      p_consent: consent,
    }),
  due: (limit: number) =>
    rpc<
      {
        id: string;
        invitationId: string;
        ownerId: string;
        ownerEmail: string | null;
        preset: Preset;
        key: string;
        kind: StageKind;
        message: MessageKind;
        document: unknown;
      }[]
    >('whatsapp_stages_due', { p_limit: limit }),
  run: (
    stageId: string,
    approved: MessageKind[],
    album: boolean,
    priceUsd: number,
    unlimited: boolean,
    planOk: boolean,
    /** the server's own reason not to run it (the event started, a thank-you before the end) */
    block: string | null = null,
  ) =>
    rpc<{ id: string; invitationId: string; status: StageStatus; outcome: unknown } | null>(
      'whatsapp_stage_run',
      {
        p_stage_id: stageId,
        p_approved: approved,
        p_album: album,
        p_price_usd: priceUsd,
        p_unlimited: unlimited,
        p_plan_ok: planOk,
        p_block: block,
      },
    ),
  counts: (ownerId: string, ids: string[]) =>
    rpc<SendCounts>('whatsapp_send_counts', { p_owner: ownerId, p_ids: ids }),
  toCheck: (limit: number) =>
    rpc<
      {
        invitationId: string;
        ownerId: string;
        status: ScheduleStatus;
        eventStart: string | null;
        document: unknown;
        email: string | null;
      }[]
    >('whatsapp_schedules_to_check', { p_limit: limit }),
  checked: (id: string, start: string) =>
    rpc<void>('whatsapp_schedule_checked', { p_id: id, p_start: start }),
  shift: (id: string, start: string) => rpc<number>('whatsapp_schedule_shift', { p_id: id, p_start: start }),
  defer: (id: string, at: string) => rpc<void>('whatsapp_stage_defer', { p_id: id, p_at: at }),
  noticeQueue: (id: string, ownerId: string, guestIds: string[], priceUsd: number, template: MessageKind) =>
    rpc<
      | ({ skipped?: Record<string, number> } & (
          | { ok: true; queued: number; balance: number; ids: string[] }
          | { ok: false; code: 'credits'; needed: number; balance: number }
          | { ok: false; code: 'nobody' }
        ))
      | null
    >('whatsapp_notice_queue', {
      p_id: id,
      p_owner: ownerId,
      p_guest_ids: guestIds,
      p_price_usd: priceUsd,
      p_template: template,
      // checked again right before it goes out, as a stage's: "you haven't answered" never reaches
      // who answered meanwhile, "you confirmed" only who did
      // by hand: a reminder to whoever hasn't answered (also a guest the invitation never reached),
      // the reminder before the event to who's coming — both checked again when it goes
      p_audience: template === 'reminder' ? 'no_answer' : template === 'event_reminder' ? 'attending' : null,
      p_stage_id: null,
    }),
};

/** What became of one send's messages (the send dialog's numbers). */
export interface SendCounts {
  sent: number;
  failed: number;
  /** left out when they went: no longer suited (answered meanwhile…) — never charged */
  skipped: number;
  /** still going */
  pending: number;
  /** waiting for a later try */
  waiting: number;
}

/** What the section's screens need beyond the guest list (features/invitations/server/guests.ts). */
export interface HubData {
  schedule: HubState['schedule'];
  stages: StoredStage[];
  history: HistoryRow[];
  /** what guests wrote to the system's number about this event, newest first */
  replies: ReplyRow[];
  /** guests who tapped "not sure yet" and haven't answered */
  maybe: string[];
  /** the invitation and the follow-up carry answer buttons (and the invitation its picture) */
  rsvpButtons: MessageKind[];
  /** sends set for later on the "send" tab (and the last week's that ran) */
  scheduledSends: ScheduledSend[];
  /** the picture at the top of the invitation (its share picture) and where the host changes it */
  picture: { src: string; edit: string } | null;
  /** the invitation's address (the guests' personal links) */
  slug: string;
  /** the messages the system's number can send here (approved templates) */
  approved: MessageKind[];
  /** the album can go with the thank-you: the plan has it and the album is on */
  album: boolean;
  /** the plan has the album (it may still be off) */
  albumFeature: boolean;
  /** the event takes replies (feature `rsvp`), or only its plan keeps them off */
  rsvp?: 'on' | 'plan';
  checkins: boolean;
  /** each message's values, in the template's languages and the invitation's */
  values: Partial<Record<Locale, EventValues>>;
  timeZone: string;
  eventDate: string;
  startTime: string;
  rsvpDeadline: string | null;
  eventStart: number;
  eventEnd: number;
  plan: PlanId;
  admin: boolean;
}

async function accountOf(userId: string) {
  const user = await getSessionUser();
  return loadAccount({ id: userId, email: user?.id === userId ? user.email : undefined });
}

/** The event's dates and the plan: what both the screen and the checks read. */
async function context(id: string, userId: string, doc: InvitationDocument) {
  const [input, account] = await Promise.all([featureInput(id), accountOf(userId)]);
  const albumFeature = !!input && !whyOff('album', input);
  const { start, end } = eventRange(doc);
  return {
    albumFeature,
    rsvp: rsvpOffer(input),
    // (at least Pro, for an event with a package of its own)
    plan: input?.plan ?? account.effective,
    admin: account.admin,
    eventStart: start.getTime(),
    eventEnd: end.getTime(),
  };
}

export async function loadHub(id: string, userId: string): Promise<HubData | null> {
  if (!isUuid(id)) return null;
  const [inv, state] = await Promise.all([hostDb.get(id, userId), hubDb.state(id, userId)]);
  if (!inv || !state) return null;
  const doc = inv.published ?? inv.draft;
  const ctx = await context(id, userId, doc);
  const locales = new Set<Locale>([...configuredTemplateLanguages().map((l) => l.locale), ...doc.locales]);
  return {
    schedule: state.schedule,
    stages: state.stages,
    history: state.history,
    replies: state.replies ?? [],
    maybe: state.maybe ?? [],
    rsvpButtons: buttonKinds(),
    scheduledSends: await scheduledDb.list(id, userId).catch((err: unknown) => {
      console.error('[whatsapp] scheduled sends unavailable', err);
      return [];
    }),
    // what Meta fetches for the header: the published invitation's (none before it is published)
    picture:
      inv.published && invitationPicture()
        ? {
            src: `/i/${inv.slug}/opengraph-image?v=${ogVersion(inv.published)}`,
            edit: `/app/invitations/${id}/edit?panel=share`,
          }
        : null,
    slug: inv.slug,
    approved: approvedKinds(),
    album: ctx.albumFeature && state.album,
    albumFeature: ctx.albumFeature,
    checkins: state.checkins,
    values: Object.fromEntries([...locales].map((l) => [l, { ...eventValues(doc, l), link: inv.slug }])),
    timeZone: doc.timezone,
    eventDate: doc.event.date,
    startTime: doc.event.startTime,
    rsvpDeadline: doc.event.rsvpDeadline,
    eventStart: ctx.eventStart,
    eventEnd: ctx.eventEnd,
    rsvp: ctx.rsvp,
    plan: ctx.plan,
    admin: ctx.admin,
  };
}

/** GET /api/invitations/:id/whatsapp/hub — the section's state, fresh. */
export async function hubState(userId: string, id: string): Promise<ApiResult> {
  const hub = await loadHub(id, userId);
  if (!hub) return fail(404, 'not_found');
  return ok({ ok: true, hub });
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const StageSchema = z.strictObject({
  key: z.string().regex(/^(invitation|followup[1-3]|event_reminder|thanks|custom[12])$/),
  kind: z.enum(STAGE_KINDS),
  message: z.enum(MESSAGE_KINDS),
  audience: z.enum(AUDIENCES),
  label: z.string().trim().max(60).nullable().default(null),
  date: z.string().regex(ISO_DATE),
  time: z.string().regex(HHMM),
  enabled: z.boolean(),
  /** send a stage that failed or was missed again (at its new time) */
  retry: z.boolean().optional(),
});
const SaveSchema = z.strictObject({
  preset: z.string().refine(isPreset),
  action: z.enum(['save', 'activate', 'pause', 'resume', 'cancel']),
  stages: z.array(StageSchema).max(8).optional(),
  /** the host confirmed their guests expect these messages (required to turn the sequence on) */
  consent: z.literal(true).optional(),
});

/**
 * PUT /api/invitations/:id/whatsapp/schedule — { preset, action, stages?, consent? }: save the
 * sequence (as a draft, or as it is when it's on), turn it on (consent required; nothing may stand in
 * its way: 422 { issues }), pause it, resume it, or cancel what is left of it. A sequence that is on
 * stays valid: an edit that breaks it is refused.
 */
export async function saveSchedule(userId: string, id: string, raw: unknown): Promise<ApiResult> {
  if (!isUuid(id)) return fail(404, 'not_found');
  const parsed = SaveSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const { action, consent } = parsed.data;
  const preset = parsed.data.preset as Preset;
  const [inv, state] = await Promise.all([hostDb.get(id, userId), hubDb.state(id, userId)]);
  if (!inv || !state) return fail(404, 'not_found');
  const doc = inv.published ?? inv.draft;
  const input = parsed.data.stages ?? null;
  if (input) {
    const keys = new Set(input.map((s) => s.key));
    if (keys.size !== input.length) return fail(400, 'invalid');
    // each stage is its key's kind, and belongs to the preset (or ran already, from an earlier one)
    const ran = new Set(
      state.stages.filter((s) => s.status !== 'scheduled' && s.status !== 'canceled').map((s) => s.key),
    );
    if (
      input.some(
        (s) => kindOfKey(s.key) !== s.kind || (!PRESET_STAGES[preset].includes(s.key) && !ran.has(s.key)),
      )
    )
      return fail(400, 'invalid');
  }
  if (action === 'activate' && !consent) return fail(400, 'consent');
  const current = state.schedule?.status ?? null;
  const status: ScheduleStatus =
    action === 'activate' || action === 'resume'
      ? 'active'
      : action === 'pause'
        ? 'paused'
        : action === 'cancel'
          ? 'canceled'
          : (current ?? 'draft');
  if (action === 'pause' && current !== 'active') return fail(409, 'not_active');
  if (action === 'resume' && current !== 'paused') return fail(409, 'not_paused');
  if (action === 'resume' && !state.schedule?.consentAt) return fail(400, 'consent');

  // the stages as they'd be stored: the input (or what's there), each with where it stands
  const stored = new Map(state.stages.map((s) => [s.key, s]));
  const drafts: StageDraft[] = (
    input ?? state.stages.map((s) => ({ ...s, ...zonedParts(Date.parse(s.sendAt), doc.timezone) }))
  ).map((s) => {
    const before = stored.get(s.key);
    const retry = 'retry' in s && s.retry && (before?.status === 'failed' || before?.status === 'missed');
    const status: StageStatus =
      !before || retry || before.status === 'canceled' ? 'scheduled' : (before.status as StageStatus);
    return {
      key: s.key,
      kind: s.kind,
      message: s.message,
      audience: s.audience,
      label: s.label ?? null,
      date: s.date,
      time: s.time,
      enabled: s.enabled,
      status,
    };
  });
  if (status === 'active') {
    const ctx = await context(id, userId, doc);
    const issues = validateSchedule(preset, drafts, {
      now: Date.now(),
      timeZone: doc.timezone,
      eventStart: ctx.eventStart,
      eventEnd: ctx.eventEnd,
      approved: approvedKinds().filter((k) => ctx.rsvp === 'on' || !asksReply(k)),
      album: ctx.albumFeature && state.album,
      plan: ctx.plan,
      admin: ctx.admin,
      published: inv.status === 'published',
      configured: cloudApiConfigured(),
      checkins: state.checkins,
    });
    // a stage that was due while the sequence was paused (or that the cron hasn't reached yet), left as
    // it was: not the host's to fix — it runs now, or is marked missed when more than 12 hours late
    const untouched = new Set(
      drafts
        .filter((d) => {
          const before = stored.get(d.key);
          return (
            before?.status === 'scheduled' &&
            zonedTimeToUtc(d.date, d.time, doc.timezone).getTime() === Date.parse(before.sendAt)
          );
        })
        .map((d) => d.key),
    );
    const blocking = issues.filter(
      (i) => i.level === 'error' && !(i.code === 'past' && i.key && untouched.has(i.key)),
    );
    if (blocking.length) return fail(422, 'issues', { issues: blocking });
  }
  const stages = input
    ? input.map((s) => ({
        key: s.key,
        kind: s.kind,
        message: s.message,
        audience: s.audience,
        label: s.kind === 'custom' ? s.label : null,
        sendAt: zonedTimeToUtc(s.date, s.time, doc.timezone).toISOString(),
        enabled: s.enabled,
        retry: !!s.retry,
      }))
    : null;
  const saved = await hubDb.save(id, userId, preset, status, stages, action === 'activate');
  if (!saved) return fail(404, 'not_found');
  // the event's start the stages were planned for: when it moves, they move with it (syncScheduleEvents).
  // Stages the host just set were set for the event as it is now; a save without them (pause, resume)
  // first moves the stored ones with the event, if it moved since
  try {
    const start = eventRange(doc).start.toISOString();
    if (stages) await hubDb.checked(id, start);
    else await hubDb.shift(id, start);
  } catch (err) {
    console.error('[whatsapp schedule] event start not recorded', id, err);
  }
  const hub = await loadHub(id, userId);
  return ok({ ok: true, hub });
}

const SendSchema = z.strictObject({
  kind: z.enum(MESSAGE_KINDS),
  guestIds: z.array(z.string().refine(isUuid)).min(1).max(5000),
  consent: z.literal(true),
  /** the invitation only: also guests who already have it (paid again) */
  resend: z.boolean().optional(),
  /** later: the moment to send it (scheduled-sends.ts); none — now */
  at: z.iso.datetime({ offset: true }).optional(),
});

/** Messages sent right away in the request; the page asks for the rest batch by batch. */
const FIRST_BATCH = 25;

/** What's left of the event's queues: sendable now, and waiting for a later try (the invitation's). */
async function progress(id: string) {
  const [pending, notices, album, waiting] = await Promise.all([
    whatsappDb.pending(id),
    noticesDb.pending(id),
    albumNoticesDb.pending(id),
    whatsappDb.waiting(id),
  ]);
  return { pending: pending + notices + album, waiting: waiting.count, retryAt: waiting.nextAt };
}

/**
 * POST /api/invitations/:id/whatsapp/messages — { kind, guestIds, consent: true, resend? }: one of the
 * approved messages, now, to the chosen guests (a credit each; who can't get it is never charged).
 * The invitation goes through its own route's rules (sendInvitations); the album needs the plan's
 * album and the album on.
 */
export async function sendMessages(userId: string, id: string, raw: unknown): Promise<ApiResult> {
  if (!isUuid(id)) return fail(404, 'not_found');
  const parsed = SendSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const { kind, guestIds, resend, at } = parsed.data;
  if (at) return scheduleSend(userId, id, { kind, guestIds, resend: !!resend, at });
  if (kind === 'invitation') return sendInvitations(userId, id, { guestIds, consent: true, resend });
  if (!cloudApiConfigured()) return fail(503, 'not_configured');
  if (!approvedKinds().includes(kind)) return fail(503, 'template');
  const inv = await hostDb.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  if (inv.status !== 'published') return fail(409, 'not_published');
  if (asksReply(kind) && rsvpOffer(await featureInput(id)) === 'plan')
    return fail(403, 'feature_off', { feature: 'rsvp', reason: 'plan' });
  if (kind === 'album') {
    const input = await featureInput(id);
    if (!input || input.ownerId !== userId) return fail(404, 'not_found');
    if (whyOff('album', input)) return fail(403, 'feature_off', { feature: 'album' });
  }
  const account = await accountOf(userId);
  if (account.admin && account.credits < guestIds.length)
    await accountDb.creditsAdd(userId, guestIds.length - account.credits, 'admin', `whatsapp:${id}`);
  const price = serverEnv().INVITES_WHATSAPP_PRICE_USD;
  const queued =
    kind === 'album'
      ? await albumNoticesDb.queue(id, userId, guestIds, price)
      : await hubDb.noticeQueue(id, userId, guestIds, price, kind);
  if (!queued) return fail(404, 'not_found');
  const skipped = queued.skipped ? { skipped: queued.skipped } : {};
  if (!queued.ok)
    return queued.code === 'credits'
      ? fail(402, 'credits', { needed: queued.needed, balance: queued.balance, ...skipped })
      : fail(422, queued.code, skipped);
  const first =
    kind === 'album' ? await processAlbumNoticeQueue(id, FIRST_BATCH) : await processNotices(id, FIRST_BATCH);
  // this send's own messages: the dialog follows them (and only them) to the end
  const ids = 'ids' in queued && Array.isArray(queued.ids) ? queued.ids : null;
  return ok({
    ok: true,
    queued: queued.queued,
    balance: queued.balance,
    ...skipped,
    ...first,
    ...(await progress(id)),
    ...(ids ? { ids, counts: await hubDb.counts(userId, ids) } : {}),
  });
}

/**
 * A send set for later (`at`): checked as far as it can be now — the system's number, the message
 * approved, the invitation published — and kept; at its time it goes through sendMessages like a send
 * now (scheduled-sends.ts runScheduledSends), credits taken then.
 */
async function scheduleSend(
  userId: string,
  id: string,
  s: { kind: MessageKind; guestIds: string[]; resend: boolean; at: string },
): Promise<ApiResult> {
  if (!cloudApiConfigured()) return fail(503, 'not_configured');
  if (!approvedKinds().includes(s.kind)) return fail(503, 'template');
  const inv = await hostDb.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  if (inv.status !== 'published') return fail(409, 'not_published');
  if (asksReply(s.kind) && rsvpOffer(await featureInput(id)) === 'plan')
    return fail(403, 'feature_off', { feature: 'rsvp', reason: 'plan' });
  const r = await scheduledDb.add(id, userId, s.kind, s.guestIds, s.resend, s.at);
  if (!r) return fail(404, 'not_found');
  if (!r.ok) return fail(422, r.code);
  return ok({
    ok: true,
    scheduled: true,
    id: r.id,
    guests: r.guests,
    scheduledSends: await scheduledDb.list(id, userId),
  });
}

/** DELETE /api/invitations/:id/whatsapp/messages — { sendId }: a send set for later, cancelled. */
export async function cancelScheduledSend(userId: string, id: string, raw: unknown): Promise<ApiResult> {
  if (!isUuid(id)) return fail(404, 'not_found');
  const sendId = (raw as { sendId?: unknown } | null)?.sendId;
  if (typeof sendId !== 'string' || !isUuid(sendId)) return fail(400, 'invalid');
  if (!(await scheduledDb.cancel(id, userId, sendId))) return fail(404, 'not_found');
  return ok({ ok: true, scheduledSends: await scheduledDb.list(id, userId) });
}

/**
 * POST /api/invitations/:id/whatsapp/messages/process — { ids? }: the next batch of every queue of the
 * event; with a send's ids, what became of its messages (sent, failed, left out, still going).
 */
export async function continueMessages(userId: string, id: string, raw?: unknown): Promise<ApiResult> {
  if (!isUuid(id)) return fail(404, 'not_found');
  const inv = await hostDb.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  if (!cloudApiConfigured()) return fail(503, 'not_configured');
  const [a, b, c] = await Promise.all([
    processQueue(id, FIRST_BATCH),
    processNotices(id, FIRST_BATCH),
    albumTemplateReady()
      ? processAlbumNoticeQueue(id, FIRST_BATCH)
      : Promise.resolve({ sent: 0, failed: 0, retried: 0 }),
  ]);
  const sum = {
    sent: a.sent + b.sent + c.sent,
    failed: a.failed + b.failed + c.failed,
    retried: a.retried + b.retried + c.retried,
  };
  const asked = (raw as { ids?: unknown } | null | undefined)?.ids;
  const ids =
    Array.isArray(asked) && asked.length <= 5000 && asked.every((x) => typeof x === 'string' && isUuid(x))
      ? (asked as string[])
      : null;
  return ok({
    ok: true,
    ...sum,
    ...(await progress(id)),
    ...(ids ? { counts: await hubDb.counts(userId, ids) } : {}),
  });
}

/**
 * The scheduled stages whose time has come: each run once (whatsapp_stage_run — its audience picked
 * now, its messages queued, or why not), with what the owner may send: the approved templates, the
 * album when their plan has it, the sequence their plan has (a plan that ended stops it), an admin's
 * credits. The queues then send them (jobs.ts runWhatsAppQueue).
 */
/**
 * Why a due stage must not run, whatever was saved (the event moved and the schedule didn't follow, a
 * stage stored before the checks): an invitation, a follow-up or a reminder before the event once the
 * event has started; a thank-you before it ended.
 */
export function stageBlock(
  stage: { message: MessageKind; document: unknown },
  now = Date.now(),
): string | null {
  const parsed = safeMigrateDocument(stage.document);
  if (!parsed.success) return null;
  let range: { start: Date; end: Date };
  try {
    range = eventRange(parsed.data);
  } catch {
    return null;
  }
  const before = ['invitation', 'reminder', 'event_reminder'].includes(stage.message);
  if (before && now >= range.start.getTime()) return 'event_started';
  if ((stage.message === 'thanks' || stage.message === 'album') && now < range.end.getTime())
    return 'before_event_end';
  return null;
}

/**
 * The schedules whose invitation changed since they were last compared with their event (runs every
 * minute, from the cron): the event moved — every stage still to come moves with it, and the host is
 * told. Never throws.
 */
export async function syncScheduleEvents(limit = 20): Promise<{ shifted: number }> {
  let shifted = 0;
  let list: Awaited<ReturnType<typeof hubDb.toCheck>> = [];
  try {
    list = await hubDb.toCheck(limit);
  } catch (err) {
    console.error('[whatsapp schedule] event check failed', err);
    return { shifted };
  }
  for (const s of list) {
    try {
      const parsed = safeMigrateDocument(s.document);
      if (!parsed.success) continue;
      const start = eventRange(parsed.data).start.toISOString();
      if (!s.eventStart) {
        await hubDb.checked(s.invitationId, start);
        continue;
      }
      if (Date.parse(s.eventStart) === Date.parse(start)) {
        await hubDb.checked(s.invitationId, start);
        continue;
      }
      const n = await hubDb.shift(s.invitationId, start);
      shifted += n;
      if (n > 0) await tellScheduleMoved(s, parsed.data, Date.parse(start) - Date.parse(s.eventStart));
    } catch (err) {
      console.error('[whatsapp schedule] event check failed', s.invitationId, err);
    }
  }
  return { shifted };
}

async function tellScheduleMoved(
  s: { invitationId: string; email: string | null },
  doc: InvitationDocument,
  deltaMs: number,
) {
  if (!s.email) return;
  const he = hostLanguageOf(doc) === 'he';
  const hours = Math.round(Math.abs(deltaMs) / 3_600_000);
  const days = Math.round(Math.abs(deltaMs) / 86_400_000);
  const by = he
    ? days >= 1
      ? `${days} ימים`
      : `${hours} שעות`
    : days >= 1
      ? `${days} days`
      : `${hours} hours`;
  const later = deltaMs > 0;
  const url = `${serverEnv().INVITES_PUBLIC_BASE_URL}/app/invitations/${s.invitationId}/guests/whatsapp?tab=smart`;
  const text = he
    ? `מועד האירוע השתנה, ולכן ההודעות המתוזמנות שעוד לא נשלחו זזו איתו ${by} ${later ? 'קדימה' : 'אחורה'}. כדאי לעבור על התזמון:`
    : `Your event's time changed, so the scheduled messages still to go moved with it, ${by} ${later ? 'later' : 'earlier'}. Worth a look:`;
  await sendEmail({
    to: s.email,
    subject: he ? 'התזמון זז עם האירוע' : 'Your schedule moved with the event',
    text: `${text}\n${url}`,
    html: `<div dir="${he ? 'rtl' : 'ltr'}"><p>${text}</p><p><a href="${url}">${url}</a></p></div>`,
    kind: 'scheduled_send',
  }).catch((err: unknown) => console.error('[whatsapp schedule] moved email failed', err));
}

export async function runDueStages(limit = 20): Promise<{ ran: number; failed: number }> {
  const out = { ran: 0, failed: 0 };
  if (!cloudApiConfigured()) return out;
  const due = await hubDb.due(limit);
  if (!due.length) return out;
  const approved = approvedKinds();
  const price = serverEnv().INVITES_WHATSAPP_PRICE_USD;
  const inputs = new Map<string, Awaited<ReturnType<typeof featureInput>>>();
  for (const stage of due) {
    try {
      if (!inputs.has(stage.invitationId))
        inputs.set(stage.invitationId, await featureInput(stage.invitationId));
      const input = inputs.get(stage.invitationId);
      const admin = isAdminEmail(stage.ownerEmail);
      const album = !!input && effectiveFeatures(input).has('album');
      // after a downgrade, the stages the plan still has keep going
      const planOk =
        !!input &&
        stageAllowed(stage.preset, stage.key, input.plan, admin || input.admin) &&
        !(asksReply(stage.message) && rsvpOffer(input) === 'plan');
      const block = stageBlock(stage);
      // a thank-you whose event hasn't ended yet (its end moved later): it waits for the end
      if (block === 'before_event_end') {
        const parsed = safeMigrateDocument(stage.document);
        if (parsed.success) {
          await hubDb.defer(stage.id, eventRange(parsed.data).end.toISOString());
          continue;
        }
      }
      const r = await hubDb.run(stage.id, approved, album, price, admin, planOk, block);
      if (!r) continue;
      out.ran++;
      const extra = (r.outcome as { invitations?: { ok?: boolean } } | null)?.invitations;
      if (r.status !== 'done' || extra?.ok === false) {
        if (r.status !== 'done') out.failed++;
        // the host hears of it right away (email, and WhatsApp on their account's phone)
        await alertStage(r.id);
      }
    } catch (err) {
      console.error('[whatsapp schedule] stage failed to run', stage.id, err);
    }
  }
  return out;
}
