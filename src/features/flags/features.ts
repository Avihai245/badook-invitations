import { PLAN_IDS, type PlanId } from '../billing/plans';

/**
 * Feature flags: which capabilities an event may use. A capability is on for an event when this
 * deployment offers it at all (a kill switch, or setup it needs: an API key, a legal approval), the
 * host hasn't switched it off for the event, and the owner's plan includes it — or the platform
 * granted it to the event (an admin, a partner). Isomorphic: the server enforces, the screens hide
 * what is off. docs/features.md lists them.
 */
export const FEATURES = [
  /** guests answer in the invitation, and the host follows who is coming (invitations/lib/rsvp-access) */
  'rsvp',
  /** per-section media, layouts and motion; the cinematic openings */
  'cinematic',
  /** the seating editor: floor plan, tables, guests at tables, print and export */
  'seating',
  /** the seating solver: seats everyone by the host's rules */
  'seating_auto',
  /** each guest gets their table number and a map to it */
  'seating_guide',
  /** check-in at the entrance and a live view of who arrived */
  'checkin',
  /** guests upload photos and videos from the event */
  'live_gallery',
  /** uploads are checked automatically before they appear */
  'gallery_ai',
  /** the gallery on the venue's screen, live */
  'projector',
  /** each guest finds the photos they appear in (biometric: needs its own approval) */
  'face_albums',
  /** a highlights video made from the gallery */
  'auto_reel',
  /** the morning after: the gallery as a designed album, a link to share and a thank-you to the guests */
  'album',
  /** guests create AI photos with the people of honor (their photos, uploaded by the host) */
  'ai_photos',
  /** languages beyond Hebrew and English */
  'languages',
  /** automatic translation, reviewed before it is published */
  'translate_ai',
  /** the invitation read aloud */
  'voice',
  /** design concepts suggested from the event and its photos */
  'art_direction',
  /** a draft link for family comments */
  'draft_review',
  /** how guests use the invitation */
  'analytics',
  /** the planning section: tasks, budget, vendors and ideas for the event */
  'planning',
  /** a plan drafted from a free-text description, and the ideas board's "summarize and suggest steps" */
  'planning_ai',
  /** the budget and the plan exported to Excel, and files attached to vendors and costs */
  'planning_export',
  /** a plan saved as the host's own template, to start their next events from */
  'planning_templates',
] as const;
export type Feature = (typeof FEATURES)[number];
export const isFeature = (v: unknown): v is Feature => FEATURES.includes(v as Feature);

/** The packages, in order: each includes the one before it. */
export const PACKAGES = ['basic', 'premium', 'vip'] as const;
export type Package = (typeof PACKAGES)[number];
/** The plans as packages: Free = Basic, Pro = Premium, Business = VIP. */
export const PACKAGE_OF_PLAN: Record<PlanId, Package> = { free: 'basic', pro: 'premium', business: 'vip' };

// the free plan is the digital invitation itself: the replies, seating, planning and insights need an
// upgrade (a free event that already used one keeps it: *_free_plan_tools.sql, *_free_plan_rsvp.sql)
const BASIC: readonly Feature[] = ['cinematic', 'languages', 'draft_review'];
const PREMIUM: readonly Feature[] = [
  ...BASIC,
  'rsvp',
  'seating',
  'analytics',
  'planning',
  'seating_auto',
  'seating_guide',
  'live_gallery',
  'gallery_ai',
  'album',
  'translate_ai',
  'voice',
  'planning_ai',
  'planning_export',
];
const VIP: readonly Feature[] = [
  ...PREMIUM,
  'checkin',
  'projector',
  'auto_reel',
  'face_albums',
  'ai_photos',
  'art_direction',
  'planning_templates',
];
export const PACKAGE_FEATURES: Record<Package, readonly Feature[]> = {
  basic: BASIC,
  premium: PREMIUM,
  vip: VIP,
};

/**
 * What the gift from a venue in Badook Events adds to its one event while it is in force ("event
 * management": *_event_gifts.sql): the replies, seating by hand and the planning section. Nothing that costs
 * us on every use. Its other half is billing/plans.ts GIFT_LIMITS.
 */
export const GIFT_FEATURES: readonly Feature[] = ['rsvp', 'seating', 'planning'];

/**
 * What stays open for an event that has been when its host keeps its memories (billing/server/memories.ts):
 * the gallery and its album, to look at — nobody uploads any more (live-gallery/state.ts).
 */
export const MEMORIES_FEATURES: readonly Feature[] = ['live_gallery', 'album'];

/** The first package that includes a feature (what an upgrade prompt offers). */
export function packageFor(feature: Feature): Package {
  return PACKAGES.find((p) => PACKAGE_FEATURES[p].includes(feature)) ?? 'vip';
}
/** The plan that gives that package. */
export const planForPackage = (p: Package): PlanId => PLAN_IDS.find((plan) => PACKAGE_OF_PLAN[plan] === p)!;

/**
 * An API's "your plan doesn't include this": 402 {code:'plan'} (a gallery turned on again after the
 * plan ended) or 403 {code:'feature_off', reason:'plan'} — as the plan to offer (from the answer's
 * `package`, else `fallback`). null for any other answer: the screen says what it says for those.
 */
export function planRefusal(status: number, body: unknown, fallback: PlanId): PlanId | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; reason?: unknown; package?: unknown };
  const refused =
    (status === 402 && b.code === 'plan') ||
    (status === 403 && b.code === 'feature_off' && b.reason === 'plan');
  if (!refused) return null;
  return PACKAGES.includes(b.package as Package) ? planForPackage(b.package as Package) : fallback;
}

/**
 * Features the host must turn on themselves for their event, even when the plan has them: face search
 * processes the faces of everyone in the gallery's photos (biometric data), so it is never on by
 * default — the host decides, event by event.
 */
export const OPT_IN: readonly Feature[] = ['face_albums'];
export const isOptIn = (f: Feature) => OPT_IN.includes(f);

/** An event's own choices: what the host switched off (or, for OPT_IN, on), what the platform granted. */
export interface FeatureOverrides {
  off: Feature[];
  grant: Feature[];
  /** the OPT_IN features the host turned on */
  on?: Feature[];
}
export const NO_OVERRIDES: FeatureOverrides = { off: [], grant: [], on: [] };

/** The stored overrides, keeping only known features (a removed feature is simply dropped). */
export function readOverrides(raw: unknown): FeatureOverrides {
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter(isFeature))] : []);
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return { off: list(o.off), grant: list(o.grant), on: list(o.on).filter(isOptIn) };
}

export interface FeatureInput {
  /** the plan in force (billing/plans effectivePlan: admins already have the top one) */
  plan: PlanId;
  admin: boolean;
  overrides: FeatureOverrides;
  /** the event has a venue's gift in force (GIFT_FEATURES) */
  gift?: boolean;
  /** the event has been, and its host pays to keep its memories (MEMORIES_FEATURES) */
  memories?: boolean;
  /** this deployment gives the guests' replies on the free plan too (INVITES_FREE_RSVP) */
  freeRsvp?: boolean;
  /** what this deployment offers (server: deploymentFeatures) */
  available: ReadonlySet<Feature>;
}

/** The host switched it off — or, for an OPT_IN feature, hasn't turned it on. */
const switchedOff = (f: Feature, overrides: FeatureOverrides) =>
  overrides.off.includes(f) || (isOptIn(f) && !(overrides.on ?? []).includes(f));

/** What an event may use. `galleryKept`: its gallery is open only as a memory (galleryOnlyKept). */
export type FeatureSet = Set<Feature> & { galleryKept?: boolean };

/** The gallery is open only because its memories are kept: to look at, with no more uploads. */
export const galleryOnlyKept = ({ plan, admin, overrides, memories }: FeatureInput): boolean =>
  !!memories &&
  !admin &&
  !overrides.grant.includes('live_gallery') &&
  !PACKAGE_FEATURES[PACKAGE_OF_PLAN[plan]].includes('live_gallery');

/** What the event may use now. */
export function effectiveFeatures(input: FeatureInput): FeatureSet {
  const { plan, admin, overrides, gift, memories, freeRsvp, available } = input;
  const pkg = PACKAGE_FEATURES[PACKAGE_OF_PLAN[plan]];
  const features: FeatureSet = new Set(
    FEATURES.filter(
      (f) =>
        available.has(f) &&
        !switchedOff(f, overrides) &&
        (admin ||
          overrides.grant.includes(f) ||
          pkg.includes(f) ||
          (!!freeRsvp && f === 'rsvp') ||
          (!!gift && GIFT_FEATURES.includes(f)) ||
          (!!memories && MEMORIES_FEATURES.includes(f))),
    ),
  );
  if (galleryOnlyKept(input)) features.galleryKept = true;
  return features;
}

/**
 * Why a feature is off for an event: not offered here, switched off by the host (an OPT_IN feature:
 * not turned on yet), or not in the plan.
 */
export function whyOff(
  feature: Feature,
  input: FeatureInput,
): 'unavailable' | 'switched_off' | 'plan' | null {
  if (!input.available.has(feature)) return 'unavailable';
  // the plan first for an OPT_IN feature: turning it on wouldn't help without the package
  if (isOptIn(feature) && !input.overrides.off.includes(feature)) {
    const planned =
      input.admin ||
      input.overrides.grant.includes(feature) ||
      PACKAGE_FEATURES[PACKAGE_OF_PLAN[input.plan]].includes(feature);
    if (!planned) return 'plan';
  }
  if (switchedOff(feature, input.overrides)) return 'switched_off';
  return effectiveFeatures(input).has(feature) ? null : 'plan';
}
