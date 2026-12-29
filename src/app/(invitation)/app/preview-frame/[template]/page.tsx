import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { cache } from 'react';
import { draftForStaff, recordDraftView } from '@/features/admin/server/draft-view';
import type { Locale } from '@/features/invitations/contracts/types';
import { PreviewFrame } from '@/features/invitations/editor/preview/PreviewFrame.client';
import { assetBasesFromEnv } from '@/features/invitations/renderer/assets';
import { cinematicFor } from '@/features/invitations/server/cinematic';
import { hostDb } from '@/features/invitations/server/host-db';
import { getTemplate } from '@/features/invitations/templates/registry';
// the page's, not the layout's: ./not-found.tsx is the site's own page, without the invitation's styles
import '@/features/invitations/ui/invitation.css';
import { serverEnv } from '@/lib/env';
import { assertInvitationsEnabled, invitationsEnabled } from '@/lib/feature';
import { getUi } from '@/lib/i18n/server';
import { requestBaseUrl } from '@/lib/request-url';
import { getSessionUser } from '@/lib/supabase/session';

type Params = Promise<{ template: string }>;
type Search = Promise<{
  invitation?: string;
  version?: string;
  entry?: string;
  lang?: string;
  /** `1`: the team's view of a customer's draft, from the admin console */
  console?: string;
}>;

/**
 * The document `?invitation=` asks for — its draft, a published `&version=`, or an entry of its
 * history (`&entry=`): null when it isn't there for this visitor. Read once for the page and its title.
 */
const standaloneDoc = cache(
  async (invitation: string, userId: string, version: string | undefined, entryId: string | undefined) => {
    const inv = await hostDb.get(invitation, userId);
    if (!inv) return null;
    const doc = entryId
      ? (await hostDb.entry(invitation, userId, Number(entryId)))?.document
      : version
        ? await hostDb.version(invitation, userId, Number(version))
        : inv.draft;
    return doc ? { inv, doc } : null;
  },
);

/** The saved draft of a customer's invitation, for the team (null: not staff, or not their role). */
const staffDoc = async (invitation: string) => {
  const inv = await draftForStaff(invitation);
  return inv && { inv, doc: inv.draft };
};

/**
 * A preview that isn't there (an unknown design, someone else's invitation, a version on another
 * design) is ./not-found.tsx: its tab is titled as the site's 404, in the visitor's language. The title
 * the browser keeps is the page's own, not the 404's (council r33-n1): without this one it is the
 * layout's "Preview".
 */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}): Promise<Metadata> {
  const entry = getTemplate((await params).template);
  const { invitation, version, entry: entryId, console: team } = await searchParams;
  let found = invitationsEnabled() && !!entry;
  if (found && invitation) {
    const user = await getSessionUser();
    // signed out: the page sends the visitor to sign in
    const shown = !user
      ? null
      : team === '1'
        ? await staffDoc(invitation)
        : await standaloneDoc(invitation, user.id, version, entryId);
    found = !user || shown?.doc.templateId === entry!.manifest.id;
  }
  if (found) return {};
  const { t } = await getUi();
  return { title: { absolute: `${t.errorPages.notFound.metaTitle} · ${t.brand}` } };
}

/**
 * The preview iframe's page — waits for the editor (or the gallery) to post a document.
 * With `?invitation=<id>` (the editor's "open in a new tab") it renders that invitation's saved draft,
 * a published `&version=<n>`, or any entry of its history (`&entry=<id>`: a publish or a save),
 * full-page for its owner — on the design that document is on (the path's template). With `&console=1`
 * it is the admin console's view of a customer's saved draft: the signed-in staff member's role decides,
 * and the view is recorded.
 */
export default async function PreviewFramePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Search;
}) {
  assertInvitationsEnabled();
  const entry = getTemplate((await params).template);
  if (!entry) notFound();
  const env = serverEnv();
  const { invitation, version, entry: entryId, lang, console: consoleParam } = await searchParams;
  const team = consoleParam === '1';
  let standalone = null;
  if (invitation) {
    const user = await getSessionUser();
    if (!user)
      redirect(
        `/login?next=${encodeURIComponent(
          team ? `/app/admin/invitations/${invitation}` : `/app/invitations/${invitation}/edit`,
        )}`,
      );
    const shown = team
      ? await staffDoc(invitation)
      : await standaloneDoc(invitation, user.id, version, entryId);
    if (!shown) notFound();
    const { inv, doc } = shown;
    // an older version may be on another design: the path names the one it is on
    if (doc.templateId !== entry.manifest.id) notFound();
    if (team) await recordDraftView(inv.id);
    const locale: Locale = doc.locales.includes(lang as Locale) ? (lang as Locale) : doc.defaultLocale;
    const query = (l: Locale) =>
      `?${new URLSearchParams({
        invitation,
        ...(team ? { console: '1' } : entryId ? { entry: entryId } : version ? { version } : {}),
        lang: l,
      }).toString()}`;
    standalone = {
      doc,
      locale,
      langHrefs: doc.locales.length > 1 ? Object.fromEntries(doc.locales.map((l) => [l, query(l)])) : null,
      cinematic: await cinematicFor(inv.id),
    };
  }
  return (
    <PreviewFrame
      template={entry.manifest}
      brand={env.INVITES_BRAND_NAME}
      bases={assetBasesFromEnv({
        supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
        templateMediaBaseUrl: env.NEXT_PUBLIC_TEMPLATE_MEDIA_BASE_URL,
      })}
      publicBaseUrl={await requestBaseUrl()}
      standalone={standalone}
    />
  );
}
