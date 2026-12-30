import { notFound, redirect } from 'next/navigation';
import { draftForStaff } from '@/features/admin/server/draft-view';

/**
 * GET /app/admin/invitations/:id/preview — the console's link to an invitation that isn't live: on to
 * the full-page preview, on the design the customer's saved draft is on.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const invitation = await draftForStaff(id);
  if (!invitation) notFound();
  redirect(
    `/app/preview-frame/${encodeURIComponent(invitation.draft.templateId)}?invitation=${invitation.id}&console=1`,
  );
}
