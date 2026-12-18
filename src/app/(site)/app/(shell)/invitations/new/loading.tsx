'use client';

import { useSearchParams } from 'next/navigation';
import { opensStartWizard } from '@/features/invitations/app/onboarding/address';
import { StartSkeleton } from '@/features/invitations/app/onboarding/StartSkeleton';
import { GallerySkeleton } from '@/features/invitations/app/skeletons';

/**
 * Shaped like the screen on its way (the address it is going to): the start wizard ("New event"), or
 * the design gallery — head, event-type chips, posters.
 */
export default function NewInvitationLoading() {
  const params = useSearchParams();
  return opensStartWizard(Object.fromEntries(params)) ? <StartSkeleton /> : <GallerySkeleton />;
}
