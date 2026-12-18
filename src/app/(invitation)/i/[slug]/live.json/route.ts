import { liveBodyFor } from '@/features/invitations/server/live-body';
import { invitationsEnabled } from '@/lib/feature';

type Params = Promise<{ slug: string }>;

// Read fresh on every request, like the invitation's page (see its note): a cached copy would switch a
// guest to another language's text from before the last publish.
export const dynamic = 'force-dynamic';

/**
 * `GET /i/<slug>/live.json` — what the live language switch needs to render the invitation's other
 * languages in the browser: its document, template and render options (renderer/live/payload.ts). The
 * page carries only the small part (the language names, titles, fonts); this comes when a guest reaches
 * for another language — or a few seconds after the cover opens. Never indexed.
 */
export async function GET(_request: Request, { params }: { params: Params }) {
  if (!invitationsEnabled()) return new Response('Not found', { status: 404 });
  const { slug } = await params;
  const body = await liveBodyFor(slug);
  if (!body) return new Response('Not found', { status: 404 });
  return Response.json(body, {
    headers: { 'x-robots-tag': 'noindex, nofollow, noarchive', 'cache-control': 'no-store' },
  });
}
