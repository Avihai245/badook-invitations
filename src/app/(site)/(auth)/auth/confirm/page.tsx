import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getUi } from '@/lib/i18n/server';
import { emailLinkType, loginPath } from '@/lib/supabase/auth-paths';
import { safeNext } from '@/lib/supabase/session';
import { ConfirmForm } from '../../AuthForms';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getUi()).t.accountPage.auth.confirm.title };
}

/**
 * /auth/confirm?token_hash=…&type=signup|recovery&next=… — the button in our sign-up and password reset
 * emails (supabase/functions/send-auth-email). It works in any browser: nothing is needed from the one
 * that signed up, often Instagram's own. The page signs the visitor in by itself; a mail scanner that
 * only fetches the address doesn't use the one-time link up.
 */
export default async function ConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token_hash?: string; type?: string; next?: string }>;
}) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const type = emailLinkType(sp.type);
  if (typeof sp.token_hash !== 'string' || !sp.token_hash || !type)
    redirect(loginPath({ error: 'link_invalid', next }));
  return <ConfirmForm tokenHash={sp.token_hash} type={type} next={next} />;
}
