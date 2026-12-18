'use client';

import { ArrowLeft, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button, Card, EmptyState } from '@/components/app';
import { adminAreaOf } from '../nav';
import { useAdminUi } from './AdminUi.client';

/**
 * "Not found" inside the console (an unknown or deleted user, invitation, ticket — an old link): in
 * the console's frame and words, with the way back to the list it came from. The site's own 404 speaks
 * to hosts about their invitations and leads to the app.
 */
export function AdminNotFound() {
  const { t, dir } = useAdminUi();
  const area = adminAreaOf(usePathname() ?? '');
  const Back = dir === 'rtl' ? ArrowRight : ArrowLeft;
  const words =
    area === 'users'
      ? { title: t.users.page.notFound, body: t.users.page.notFoundBody, back: t.users.page.back }
      : area === 'invitations'
        ? {
            title: t.invitations.page.notFound,
            body: t.invitations.page.notFoundBody,
            back: t.invitations.page.back,
          }
        : area === 'support'
          ? {
              title: t.support.ticket.notFound,
              body: t.support.ticket.notFoundBody,
              back: t.support.ticket.back,
            }
          : null;
  const href =
    area === 'users' || area === 'invitations' || area === 'support' ? `/app/admin/${area}` : '/app/admin';
  return (
    <Card data-testid="admin-not-found">
      <EmptyState
        titleAs="h1"
        title={words?.title ?? t.notFound.title}
        description={words?.body ?? t.notFound.body}
        action={
          <Button variant="secondary" icon={<Back />} asChild>
            <Link href={href}>{words?.back ?? t.notFound.back}</Link>
          </Button>
        }
      />
    </Card>
  );
}
