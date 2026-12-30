'use client';

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { cn } from '@/components/app/utils';
import { useUi } from '@/lib/i18n/client';
import { SIGNED_IN_COOKIE } from '@/lib/supabase/auth-paths';
import { SIGNUP_BAR_ATTR, SIGNUP_BAR_FROM, SIGNUP_BAR_UNTIL } from './signup-bar';

const SIGNED_IN = new RegExp(`(?:^|; )${SIGNED_IN_COOKIE}=1(?:;|$)`);
/** Far past any page's height: what is beyond that edge of the screen counts as in view. */
const FAR = '1000000px';

/**
 * Phones only: "create an invitation for free", kept at the bottom of the screen while the visitor
 * scrolls the home page. It comes in once the first screen's own button is above the screen, and leaves
 * when the closing section, which has the same button, comes in (the footer under it stays clear too).
 */
export function SignupBar() {
  const { t } = useUi();
  const [past, setPast] = useState(false);
  const [ended, setEnded] = useState(false);
  const shown = past && !ended;

  useEffect(() => {
    const from = document.getElementById(SIGNUP_BAR_FROM);
    const until = document.getElementById(SIGNUP_BAR_UNTIL);
    if (!from || !until || SIGNED_IN.test(document.cookie)) return;
    // each edge is one-sided, so a jump over the element (a link to a section) is noticed as well
    const start = new IntersectionObserver((e) => setPast(!e.at(-1)!.isIntersecting), {
      rootMargin: `0px 0px ${FAR} 0px`,
    });
    const end = new IntersectionObserver((e) => setEnded(e.at(-1)!.isIntersecting), {
      rootMargin: `${FAR} 0px 0px 0px`,
    });
    start.observe(from);
    end.observe(until);
    return () => {
      start.disconnect();
      end.disconnect();
    };
  }, []);

  useEffect(() => {
    document.documentElement.toggleAttribute(SIGNUP_BAR_ATTR, shown);
    return () => document.documentElement.removeAttribute(SIGNUP_BAR_ATTR);
  }, [shown]);

  return (
    <div
      data-testid="signup-bar"
      inert={!shown}
      className={cn(
        // under the header (z-40), whose menu opens over the page
        'pointer-events-none fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-30 transition-[translate,opacity,visibility] duration-300 motion-reduce:transition-none sm:hidden print:hidden',
        !shown && 'invisible translate-y-6 opacity-0',
      )}
    >
      {/* the deep gold rather than the primary button's ink: the page has dark bands to stand out on */}
      <Link
        href="/signup"
        className="pointer-events-auto flex h-13 items-center justify-center gap-2 rounded-btn bg-brand-strong text-[16px] font-semibold text-white shadow-[0_14px_32px_-10px_rgba(28,25,23,0.6)] ring-1 ring-white/25 transition-colors select-none active:bg-[#68441f]"
      >
        {t.site.hero.stickyStart}
        <ArrowRight className="icon-dir size-[18px]" aria-hidden />
      </Link>
    </div>
  );
}
