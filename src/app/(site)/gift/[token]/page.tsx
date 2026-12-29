import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Button } from '@/components/app/Button';
import { GiftCard, GiftItems } from '@/features/gifts/GiftCard';
import { viewGift } from '@/features/gifts/server';
import { giftText } from '@/features/gifts/text';
import { SiteFooter } from '@/features/site/SiteFooter';
import { SiteHeader } from '@/features/site/SiteHeader.client';
import { assertInvitationsEnabled } from '@/lib/feature';
import { fmt } from '@/lib/i18n/app';
import { getUi } from '@/lib/i18n/server';
import { getSessionUser } from '@/lib/supabase/session';

type Params = Promise<{ token: string }>;

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getUi();
  return {
    title: giftText(locale).metaTitle,
    robots: { index: false, follow: false },
    // the link is personal: it isn't told to the pages this one links to
    referrer: 'no-referrer',
  };
}

/**
 * /gift/[token] — a venue's gift to a customer who closed an event through Badook Events: who it is
 * from and what it holds, before signing up (docs/partner-api.md). Taking it is /app/gift/[token].
 */
export default async function GiftPage({ params }: { params: Params }) {
  assertInvitationsEnabled();
  const [{ token }, { locale, t }, user] = await Promise.all([params, getUi(), getSessionUser()]);
  // signed in already: straight to taking it
  if (user) redirect(`/app/gift/${encodeURIComponent(token)}`);
  const gift = await viewGift(token, null);
  if (!gift) notFound();
  const g = giftText(locale);
  const next = encodeURIComponent(`/app/gift/${token}`);
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main
        id="main"
        className="flex-1 bg-[radial-gradient(60%_60%_at_85%_0%,#F8E3D6,transparent_70%)] px-4 py-10 sm:py-16"
      >
        {gift.status === 'open' ? (
          <GiftCard g={g} venue={gift.venue} title={g.title} body={fmt(g.body, { venue: gift.venue })}>
            <GiftItems g={g} />
            <div>
              <Button size="lg" fullWidth asChild>
                <Link href={`/signup?next=${next}`} data-testid="gift-start">
                  {g.cta}
                </Link>
              </Button>
              <p className="mt-2.5 text-center text-[14px] text-muted">{g.ctaNote}</p>
            </div>
          </GiftCard>
        ) : gift.status === 'ended' ? (
          <GiftCard g={g} venue={gift.venue} title={g.ended} body={g.endedBody}>
            <Button size="lg" fullWidth asChild>
              <Link href="/signup?next=%2Fapp%2Finvitations%2Fnew">{g.free}</Link>
            </Button>
          </GiftCard>
        ) : (
          <GiftCard g={g} venue={gift.venue} title={g.taken} body={g.takenBody}>
            <Button size="lg" fullWidth asChild>
              <Link href={`/login?next=${next}`}>{g.login}</Link>
            </Button>
          </GiftCard>
        )}
      </main>
      <SiteFooter t={t} />
    </div>
  );
}
