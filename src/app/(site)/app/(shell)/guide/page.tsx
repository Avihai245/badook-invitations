import { redirect } from 'next/navigation';
import { guideHref } from '@/features/guide/paths';
import { getUi } from '@/lib/i18n/server';

/** /app/guide — where the guide used to be: now the public guides, in the host's language. */
export default async function Page() {
  const { locale } = await getUi();
  redirect(guideHref(locale));
}
