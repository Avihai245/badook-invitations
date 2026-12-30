'use client';

import { ExternalLink } from 'lucide-react';
import { Hint } from '@/components/app';
import type { InvitationStatus } from '../../lists';
import { useAdminUi } from '../AdminUi.client';
import { viewLink } from './view-link';

/** "View invitation" under an invitation's name in a list: the guests' page, or the saved draft. */
export function InvitationViewLink({
  invitation,
}: {
  invitation: { id: string; slug: string; status: InvitationStatus; title: string | null };
}) {
  const { t, can } = useAdminUi();
  const P = t.invitations.page;
  const view = viewLink(invitation, can);
  if (!view) return null;
  return (
    <Hint text={view.kind === 'public' ? P.openPublicHelp : P.openDraftHelp}>
      <a
        href={view.href}
        target="_blank"
        rel="noreferrer"
        aria-label={`${P.viewInvitation}: ${invitation.title ?? invitation.slug}`}
        data-testid="admin-invitation-view"
        className="mt-1 inline-flex min-h-7 items-center gap-1.5 self-start text-[13px] font-medium whitespace-nowrap underline underline-offset-2 hover:no-underline"
      >
        <ExternalLink aria-hidden className="size-3.5" />
        {P.viewInvitation}
      </a>
    </Hint>
  );
}
