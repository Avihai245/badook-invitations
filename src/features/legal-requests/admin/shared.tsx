'use client';

import { useRouter } from 'next/navigation';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  type FocusEvent as ReactFocusEvent,
  type RefObject,
} from 'react';
import { useToast } from '@/components/app';
import type { AppDict } from '@/lib/i18n/app';
import type { Emailed } from '../server/admin-api';

export type AdminStrings = AppDict['legalRequests']['admin'];

export const legalHref = (q: { tab: string; show: string; id?: string | null }) =>
  `/app/admin/legal?tab=${q.tab}&show=${q.show}${q.id ? `&id=${q.id}` : ''}`;

/**
 * Calls one of the console's legal actions (JSON), then a toast — success (saying plainly whether the
 * outcome email went), or the reason in words — and the page refreshed. Signed out: to the sign-in page.
 */
export function useLegalAction(s: AdminStrings) {
  const { toast } = useToast();
  const router = useRouter();
  return useCallback(
    async (url: string, body: unknown): Promise<boolean> => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => null);
      if (res?.status === 401) {
        window.location.assign(
          `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
        );
        return false;
      }
      const json = ((await res?.json().catch(() => null)) ?? {}) as { code?: string; emailed?: Emailed };
      if (res?.ok) {
        const mail = json.emailed;
        toast({
          title:
            mail === 'sent'
              ? s.actions.toasts.mailSent
              : mail === 'failed'
                ? s.actions.toasts.mailFailed
                : s.actions.toasts.done,
          variant: mail === 'failed' ? 'danger' : 'success',
          ...(mail === 'failed' ? { duration: Infinity } : {}),
        });
        router.refresh();
        return true;
      }
      const code = json.code ?? (res ? 'server_error' : 'network');
      const errors = s.errors as Record<string, string>;
      toast({ title: errors[code] ?? errors.conflict ?? '', variant: 'danger' });
      if (code === 'not_found') router.refresh();
      return false;
    },
    [router, s, toast],
  );
}

/**
 * The decisions' buttons (`data-action` on each): one that had the focus — given back to it as its
 * confirmation closed — may be gone with the page's refresh after the decision ("hide" becomes
 * "restore", "keep" resolves the report and takes the decisions away). The focus would fall to <body>
 * and a keyboard or screen-reader user would start again from the top: it goes to the button that took
 * its place (`swap`), else to the decisions' heading. Spread the result on the buttons' container.
 */
export function useFocusAfterDecision(
  heading: RefObject<HTMLElement | null>,
  swap: (action: string) => string | null = () => null,
) {
  const box = useRef<HTMLDivElement>(null);
  // the decision whose button has the focus (kept when the button is taken away with it)
  const focused = useRef<string | null>(null);
  useLayoutEffect(() => {
    const was = focused.current;
    const el = box.current;
    if (!was || !el || el.querySelector(`[data-action="${was}"]`)) return;
    focused.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const next = swap(was);
    const to = next ? el.querySelector<HTMLElement>(`[data-action="${next}"]`) : null;
    (to ?? heading.current)?.focus();
  });
  return {
    ref: box,
    onFocus: (e: ReactFocusEvent<HTMLDivElement>) => {
      focused.current =
        (e.target as HTMLElement).closest('[data-action]')?.getAttribute('data-action') ?? null;
    },
    // moved on to somewhere else (a window, another control); a button taken away has none to go to
    onBlur: (e: ReactFocusEvent<HTMLDivElement>) => {
      if (e.relatedTarget) focused.current = null;
    },
  };
}
