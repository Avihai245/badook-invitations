import { arrangeWords } from '@/features/seating/api';
import { seatingDeps, seatingRoute } from '@/features/seating/server';

type Params = { params: Promise<{ id: string }> };

/** POST /api/invitations/:id/seating/arrange { text } — an instruction in words, read into changes to approve. */
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  return seatingRoute(request, (userId, body) => arrangeWords(userId, id, body, seatingDeps));
}
