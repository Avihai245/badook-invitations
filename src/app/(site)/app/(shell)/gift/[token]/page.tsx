import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Button } from '@/components/app';
import { loadAccount } from '@/features/billing/server/account';
import { takeGift } from '@/features/gifts/actions';
import { GiftCard, GiftItems } from '@/features/gifts/GiftCard';
import { viewGift } from '@/features/gifts/server';
import { giftText } from '@/features/gifts/text';
import { ownerInvitations } from '@/features/invitations/app/workspace/data';
import { hostsLine } from '@/features/invitations/lib/text';
import { fmt } from '@/lib/i18n/app';
import { getUi } from '@/lib/i18n/server';
import { requireUser } from '@/lib/supabase/session';

type Params = Promise<{ token: string }>;

export async function generateMetadata(): Promise<Metadata> {
  const { locale } = await getUi();
  return { title: giftText(locale).metaTitle, referrer: 'no-referrer' };
}

/** /app/gift/[token] — the signed-in customer takes the venue's gift: for an event they have, or a new one. */
export default async function TakeGiftPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ token }, { error }] = await Promise.all([params, searchParams]);
  const user = await requireUser(`/app/gift/${encodeURIComponent(token)}`);
  const [{ locale, t }, gift] = await Promise.all([getUi(), viewGift(token, user.id)]);
  if (!gift) notFound();
  const g = giftText(locale);

  if (gift.status === 'taken' || gift.status === 'ended' || gift.invitationId) {
    const mine = gift.status === 'mine';
    return (
      <div className="px-4 py-8 sm:py-12">
        <GiftCard
          g={g}
          venue={gift.venue}
          title={mine ? g.mine : gift.status === 'taken' ? g.taken : g.ended}
          body={mine ? g.mineBody : gift.status === 'taken' ? g.takenBody : g.endedBody}
        >
          <Button size="lg" fullWidth asChild>
            <Link href={gift.invitationId ? `/app/invitations/${gift.invitationId}` : '/app/invitations'}>
              {gift.invitationId ? g.toEvent : t.list.title}
            </Link>
          </Button>
        </GiftCard>
      </div>
    );
  }

  const [items, account] = await Promise.all([ownerInvitations(user.id), loadAccount(user)]);
  const events = items.filter((i) => i.status !== 'archived' && i.eventType !== 'save_the_date');
  const room =
    account.limits.activeInvitations === null || account.activeInvitations < account.limits.activeInvitations;
  const problem =
    error === 'has_gift' || error === 'bad_event' ? g.errors[error] : error ? g.errors.other : null;
  // only a new event to choose: one button
  const only = !events.length;
  return (
    <div className="px-4 py-8 sm:py-12">
      <GiftCard
        g={g}
        venue={gift.venue}
        title={gift.status === 'mine' ? g.mine : g.title}
        body={gift.status === 'mine' ? g.mineWaiting : fmt(g.body, { venue: gift.venue })}
      >
        <GiftItems g={g} />
        {problem ? (
          <p role="alert" className="rounded-input border border-line bg-subtle px-3 py-2.5 text-[14px]">
            {problem}
          </p>
        ) : null}
        <form action={takeGift} className="flex flex-col gap-3">
          <input type="hidden" name="token" value={token} />
          {only ? null : <h2 className="text-[17px] font-bold">{g.choose}</h2>}
          {events.map((item) => {
            const name = hostsLine(item.hosts, item.defaultLocale) || t.eventTypes[item.eventType];
            return (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line p-3.5"
              >
                <span className="min-w-0 font-semibold break-words">{name}</span>
                <Button
                  type="submit"
                  name="event"
                  value={item.id}
                  aria-label={`${g.existing}: ${name}`}
                  data-testid="gift-existing"
                >
                  {g.existing}
                </Button>
              </div>
            );
          })}
          {room ? (
            <Button
              type="submit"
              name="event"
              value="new"
              size="lg"
              variant={only ? 'primary' : 'secondary'}
              fullWidth
              data-testid="gift-new"
            >
              {g.freshCta}
            </Button>
          ) : (
            <p className="text-[14px] text-pretty text-muted">{g.full}</p>
          )}
        </form>
      </GiftCard>
    </div>
  );
}
