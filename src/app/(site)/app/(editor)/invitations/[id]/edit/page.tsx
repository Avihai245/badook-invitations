import { rsvpOffer } from '@/features/invitations/server/rsvp-access';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { loadAccount } from '@/features/billing/server/account';
import { isStarting, withoutLocked } from '@/features/billing/server/starting';
import { eventLimits } from '@/features/billing/plans';
import { effectiveFeatures, whyOff, type Feature } from '@/features/flags/features';
import { deploymentFeatures, featureInput } from '@/features/flags/server';
import { assistAvailable } from '@/features/invitations/assist/deps';
import { Editor } from '@/features/invitations/editor/Editor';
import type { StudioAccess } from '@/features/invitations/editor/state/EditorProvider';
import { fontFaceCss, libraryDisplayFamilies, pageFontFaces } from '@/features/invitations/fonts';
import { FONT_LIBRARY } from '@/features/invitations/fonts/library';
import { hostsLine } from '@/features/invitations/lib/text';
import { hasUnpublishedChanges } from '@/features/invitations/lib/versions';
import { assetBasesFromEnv } from '@/features/invitations/renderer/assets';
import { galleryDb } from '@/features/live-gallery/server/db';
import { hostDb } from '@/features/invitations/server/host-db';
import { getTemplate } from '@/features/invitations/templates/registry';
import { serverEnv } from '@/lib/env';
import { getUi, getUiLocale } from '@/lib/i18n/server';
import { requestBaseUrl } from '@/lib/request-url';
import { getSessionUser, requireUser } from '@/lib/supabase/session';

type Params = Promise<{ id: string }>;

/** The host's own invitation (null: not theirs), read once for the title and the page. */
const ownDraft = cache((id: string, ownerId: string) => hostDb.get(id, ownerId));

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const [{ id }, { t, locale }, user] = await Promise.all([params, getUi(), getSessionUser()]);
  const inv = user ? await ownDraft(id, user.id) : null;
  if (!inv) return { title: t.errorPages.notFound.metaTitle };
  const l = inv.draft.locales.includes(locale) ? locale : inv.draft.defaultLocale;
  return { title: hostsLine(inv.draft.hosts, l) || t.eventTypes[inv.eventType] };
}

/** /app/invitations/[id]/edit — the editor (§7.3, §9B.3-D), full screen without the app shell. */
export default async function EditInvitationPage({ params }: { params: Params }) {
  const { id } = await params;
  const user = await requireUser(`/app/invitations/${id}/edit`);
  const env = serverEnv();
  const [inv, uiLocale, account, publicBaseUrl, eventInput, gallery, starting] = await Promise.all([
    ownDraft(id, user.id),
    getUiLocale(),
    loadAccount(user),
    // the address the host sees and copies (the site's own domain, not a placeholder)
    requestBaseUrl(),
    // the event's features: what the preview shows (`cinematic`), the languages it may add
    // (`languages`), the gallery section (`live_gallery`) and the studio's capabilities (on, or offered
    // as an upgrade). A database hiccup: what this deployment offers, and no studio cards.
    featureInput(id).catch((err: unknown) => {
      console.error('editor: the event’s features are unavailable', err);
      return null;
    }),
    // the gallery section's form says when the event's gallery isn't on yet
    galleryDb.invitationLink(id).catch(() => null),
    isStarting(user),
  ]);
  if (!inv) notFound();
  const entry = getTemplate(inv.templateId);
  if (!entry) notFound();
  // before the first invitation is out, the tools only a higher plan opens aren't in the editor
  const input = eventInput && starting ? withoutLocked(eventInput) : eventInput;
  const features = input ? effectiveFeatures(input) : deploymentFeatures();
  const studio = (feature: Feature): StudioAccess | undefined => {
    if (!input) return undefined;
    const why = whyOff(feature, input);
    return why === null ? 'on' : why === 'plan' ? 'plan' : undefined;
  };
  const unpublishedChanges = hasUnpublishedChanges(inv);
  return (
    <>
      {/* The font pair cards render the hosts' names in every pair of the template — in each script of
          the invitation's languages — and each font library pair's name in its display faces. */}
      <style
        dangerouslySetInnerHTML={{
          __html: [
            fontFaceCss(pageFontFaces(entry.manifest, undefined, inv.draft.locales)),
            fontFaceCss(libraryDisplayFamilies(), [400]),
            // the font suggestions write a line in each suggested library pair's text face
            fontFaceCss(new Set(FONT_LIBRARY.flatMap((p) => [p.body.latin, p.body.hebrew])), [400]),
          ].join('\n'),
        }}
      />
      <Editor
        draft={inv.draft}
        meta={{
          id: inv.id,
          slug: inv.slug,
          status: inv.status,
          version: inv.version,
          publishedAt: inv.publishedAt,
          unpublishedChanges,
        }}
        updatedAt={inv.updatedAt}
        templateId={entry.manifest.id}
        bases={assetBasesFromEnv({
          supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
          templateMediaBaseUrl: env.NEXT_PUBLIC_TEMPLATE_MEDIA_BASE_URL,
        })}
        publicBaseUrl={publicBaseUrl}
        uiLocale={uiLocale}
        features={{
          removeBranding: account.limits.removeBranding,
          premiumTemplates: eventLimits(account.limits, !!input?.gift).premiumTemplates,
          cinematic: features.has('cinematic'),
          languages: features.has('languages'),
          liveGallery: features.has('live_gallery'),
          galleryOn: !!gallery?.enabled,
          assist: assistAvailable() && (account.limits.aiTools || !starting),
          assistLocked: !account.limits.aiTools,
          rsvp: rsvpOffer(input),
          starting,
          draftReview: studio('draft_review'),
          artDirection: studio('art_direction'),
          // the voice card carries the event's own switch: shown also while the host has it off
          voice: input && whyOff('voice', input) === 'switched_off' ? 'on' : studio('voice'),
          translate: studio('translate_ai'),
        }}
      />
    </>
  );
}
