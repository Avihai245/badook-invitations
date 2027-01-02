import type { Metadata } from 'next';
import { agentHere } from '@/features/agent-exec/server/access';
import { isAdminEmail } from '@/features/billing/server/account';
import { isStarting } from '@/features/billing/server/starting';
import { NO_OVERRIDES, whyOff } from '@/features/flags/features';
import { PLAN_LIMITS } from '@/features/billing/plans';
import { accountFeatures, deploymentFeatures } from '@/features/flags/server';
import { TemplateGallery, type DevPreviews } from '@/features/invitations/app/gallery/TemplateGallery';
import { galleryFontUrls } from '@/features/invitations/app/poster-art';
import { POSTER_FONT_CSS, PREVIEW_FONT_CSS } from '@/features/invitations/app/poster-fonts';
import { assetBasesFromEnv } from '@/features/invitations/renderer/assets';
import { devRoutesEnabled } from '@/lib/dev-routes';
import { serverEnv } from '@/lib/env';
import { getUi } from '@/lib/i18n/server';
import { getSessionUser } from '@/lib/supabase/session';
import { opensStartWizard } from '@/features/invitations/app/onboarding/address';
import { StartWizard } from '@/features/invitations/app/onboarding/StartWizard';
import { EVENT_TYPES, type EventType } from '@/features/invitations/contracts/types';

const isEventType = (v: string): v is EventType => (EVENT_TYPES as readonly string[]).includes(v);

type SearchParams = Record<string, string | string[] | undefined>;

/** The tab's title: "New event" on the start wizard, the gallery's own on the gallery. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}): Promise<Metadata> {
  const [{ t }, params] = await Promise.all([getUi(), searchParams]);
  return { title: opensStartWizard(params) ? t.start.metaTitle : t.gallery.title };
}

/**
 * Dev/QA (`?previews=fixture|missing`, dev routes only): every card gets the fixture poster + video of
 * tests/fixtures/media, or a video that 404s (the poster must stay).
 */
function devPreviews(param: string | string[] | undefined): DevPreviews | null {
  if (!devRoutesEnabled()) return null;
  if (param === 'fixture')
    return { image: '/dev/media/cover-poster.png', video: '/dev/media/cover-open.webm' };
  if (param === 'missing') return { image: null, video: '/dev/media/not-produced.webm' };
  return null;
}

/** /app/invitations/new — the start wizard → the template gallery (§9B.3-B) → preview → wizard. */
export default async function NewInvitationPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const env = serverEnv();
  const [params, user] = await Promise.all([searchParams, getSessionUser()]);
  const { previews, template, type } = params;
  // "New event" starts with three questions (the start wizard); the gallery is the next screen, or
  // straight away for a link to a design (?template=), a type (?type=) or "skip" (?gallery=1)
  // the host's plan in force and this deployment (before signing in: only what this deployment offers)
  // nothing published yet on the free plan (`starting`): no locks and no upgrades on the way to the first
  // invitation. All asked at once: each is a trip to the database's region
  const wizard = opensStartWizard(params);
  const [account, starting, agent] = await Promise.all([
    user ? accountFeatures(user).catch(() => null) : null,
    user ? isStarting(user) : false,
    wizard ? agentHere() : ('off' as const),
  ]);
  if (wizard) {
    const offered = deploymentFeatures();
    const locked = (['planning', 'seating'] as const)
      .filter((f) => account && offered.has(f) && !account.features.has(f))
      .map((f) => (f === 'planning' ? ('plan' as const) : f));
    // the free plan is the invitation alone: with nothing else to choose, the wizard doesn't ask
    const inviteOnly =
      !!account &&
      !(['planning', 'seating', 'live_gallery', 'checkin'] as const).some((f) => account.features.has(f));
    return (
      <StartWizard
        agent={agent === 'on' || (agent === 'plan' && !starting)}
        locked={locked}
        inviteOnly={inviteOnly}
      />
    );
  }
  // languages beyond Hebrew and English (feature `languages`)
  const moreLanguages = (account ? account.features : deploymentFeatures()).has('languages');
  // "quick create with AI" is part of the paid plans
  const aiLocked = account ? !PLAN_LIMITS[account.plan].aiTools : false;
  // "design it from my photos" (feature `art_direction`)
  const why = account
    ? whyOff('art_direction', {
        plan: account.plan,
        admin: account.admin,
        overrides: NO_OVERRIDES,
        available: deploymentFeatures(),
      })
    : 'unavailable';
  const studio =
    why === null
      ? { access: 'on' as const, cinematic: account!.features.has('cinematic') }
      : why === 'plan' && !starting
        ? { access: 'plan' as const, cinematic: false }
        : null;
  const initialTemplateId = typeof template === 'string' ? template : null;
  return (
    <TemplateGallery
      // a fresh mount whenever ?template= changes (e.g. a new link from the support chat while already
      // on this page): a client re-render alone wouldn't reopen the preview dialog, since preview is
      // only ever set from this prop once, on mount
      key={initialTemplateId ?? 'gallery'}
      moreLanguages={moreLanguages}
      aiLocked={aiLocked}
      aiHidden={aiLocked && starting}
      premiumLocked={!!account && !PLAN_LIMITS[account.plan].premiumTemplates}
      bases={assetBasesFromEnv({
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        templateMediaBaseUrl: env.NEXT_PUBLIC_TEMPLATE_MEDIA_BASE_URL,
      })}
      fonts={galleryFontUrls() ?? { css: `${POSTER_FONT_CSS}\n${PREVIEW_FONT_CSS}` }}
      devPreviews={devPreviews(previews)}
      // unlisted designs (manifest `listed: false`) are the platform admins' to try
      admin={isAdminEmail(user?.email)}
      studio={studio}
      initialTemplateId={initialTemplateId}
      initialType={typeof type === 'string' && isEventType(type) ? type : null}
    />
  );
}
