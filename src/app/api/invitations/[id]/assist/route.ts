import { assistDeps } from '@/features/invitations/assist/deps';
import { editInWords } from '@/features/invitations/assist/server';
import { hostRoute } from '@/features/invitations/server/host-route';

type Params = { params: Promise<{ id: string }> };

/**
 * POST /api/invitations/:id/assist { text, locale } — the host's instruction in words, read into
 * changes for the editor to apply (one undo step). Nothing is saved here.
 */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  return hostRoute(request, (userId, body, deps, user) =>
    editInWords(userId, id, body, assistDeps(deps, user)),
  );
}
