import { ArrowRight, CalendarHeart } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { PageHeader } from '@/components/app';
import { GO_NAMES, eventGoPath, isEventGo } from '@/features/guide/go';
import { ownerInvitations } from '@/features/invitations/app/workspace/data';
import { hostsLine } from '@/features/invitations/lib/text';
import { fmt } from '@/lib/i18n/app';
import { getUi } from '@/lib/i18n/server';
import { requireUser } from '@/lib/supabase/session';

type Params = Promise<{ screen: string }>;

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getUi();
  return { title: t.helpCenter.pick.title };
}

/**
 * /app/go/<screen> — where the public guide's "open in the app" links lead: the guide doesn't know the
 * reader, so the screen of their event is found here. One active event: straight to it; several: they
 * choose; none yet: a new event.
 */
export default async function GoPage({ params }: { params: Params }) {
  const { screen } = await params;
  if (!isEventGo(screen)) notFound();
  const user = await requireUser(`/app/go/${screen}`);
  const [items, { t, locale }] = await Promise.all([ownerInvitations(user.id), getUi()]);
  const active = items.filter((i) => i.status !== 'archived');
  if (!active.length) redirect('/app/invitations/new');
  if (active.length === 1) redirect(eventGoPath(screen, active[0]!.id));
  const pick = t.helpCenter.pick;
  return (
    <div className="mx-auto max-w-[680px] px-4 pt-6 pb-16 sm:px-6" data-testid="go-pick">
      <PageHeader
        size="section"
        title={pick.title}
        description={fmt(pick.body, { screen: GO_NAMES[screen][locale] })}
      />
      <ul className="mt-6 flex flex-col gap-2.5">
        {active.map((i) => (
          <li key={i.id}>
            <Link
              href={eventGoPath(screen, i.id)}
              className="flex items-center gap-3 rounded-[16px] border border-line bg-surface p-4 text-[16px] font-semibold hover:border-brand-line hover:bg-brand-soft/40"
            >
              <CalendarHeart aria-hidden className="size-5 shrink-0 text-brand" />
              <span className="min-w-0 flex-1 truncate">
                {hostsLine(i.hosts, i.defaultLocale) || t.eventTypes[i.eventType]}
              </span>
              <ArrowRight aria-hidden className="icon-dir size-4 shrink-0 text-faint" />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
