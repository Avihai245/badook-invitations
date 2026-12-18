import { AdminNotFound } from '@/features/admin/ui/AdminNotFound.client';

/**
 * notFound() of a console page (an unknown user, invitation or ticket): inside the console's frame,
 * in its words. Someone who isn't staff never gets here — the console's layout answers them with the
 * site's own 404 (a boundary here wraps the pages, not the layout).
 */
export default function AdminNotFoundPage() {
  return <AdminNotFound />;
}
