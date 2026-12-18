'use client';

import { BookOpen } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PageHeader } from '@/components/app';
import { startNavProgress } from '@/components/app/NavEffects.client';
import { useUi } from '@/lib/i18n/client';
import { openSupport } from '@/features/support/open';
import { GuideArticleView, GuideIndex, articleBySlug } from './GuideView';
import { TourVideo } from '@/features/site/DemoVideo.client';

/** A guide screen's move: the top bar shows at once, as for a link (a server-rendered screen can take a moment). */
function go(router: ReturnType<typeof useRouter>, href: string) {
  startNavProgress();
  router.push(href);
}

/** /app/guide — the written guide as a page: its search, the stages' articles and the FAQ. */
export function GuidePage() {
  const { t } = useUi();
  const router = useRouter();
  return (
    <div className="mx-auto max-w-[980px] px-4 pt-6 pb-16 sm:px-6" data-testid="guide-page">
      <PageHeader
        size="section"
        title={
          <span className="inline-flex items-center gap-2">
            <BookOpen aria-hidden className="size-6 text-brand-deep" />
            {t.helpCenter.pageTitle}
          </span>
        }
        description={t.helpCenter.pageSubtitle}
      />
      <TourVideo className="mt-6" />
      <div className="mt-6">
        <GuideIndex onOpen={(slug) => go(router, `/app/guide/${slug}`)} onAsk={(q) => openSupport(q)} />
      </div>
    </div>
  );
}

/** /app/guide/<slug> — one article as a page. */
export function GuideArticlePage({ slug }: { slug: string }) {
  const router = useRouter();
  const article = articleBySlug(slug);
  if (!article) return null;
  return (
    <div className="mx-auto max-w-[760px] px-4 pt-6 pb-16 sm:px-6">
      <GuideArticleView
        article={article}
        onOpen={(next) => go(router, `/app/guide/${next}`)}
        onBack={() => go(router, '/app/guide')}
      />
    </div>
  );
}
