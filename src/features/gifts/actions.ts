'use server';

import { redirect } from 'next/navigation';
import { revalidateInvitationPageById } from '@/features/invitations/server/revalidate';
import { requireUser } from '@/lib/supabase/session';
import { claimGift } from './server';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The gift page's buttons: takes the gift for one of the user's events, or for the one they create now. */
export async function takeGift(form: FormData): Promise<void> {
  const token = String(form.get('token') ?? '');
  const chosen = String(form.get('event') ?? '');
  const page = `/app/gift/${encodeURIComponent(token)}`;
  const user = await requireUser(page);
  const invitationId = UUID.test(chosen) ? chosen : null;
  const result = await claimGift(token, user.id, invitationId).catch((err: unknown) => {
    console.error('[gift] claim', err);
    return null;
  });
  if (!result) redirect(`${page}?error=other`);
  if (!result.ok)
    redirect(
      result.code === 'bad_event' || result.code === 'has_gift' ? `${page}?error=${result.code}` : page,
    );
  if (result.invitationId) {
    await revalidateInvitationPageById(result.invitationId).catch(() => undefined);
    redirect(`/app/invitations/${result.invitationId}`);
  }
  redirect('/app/invitations/new');
}
