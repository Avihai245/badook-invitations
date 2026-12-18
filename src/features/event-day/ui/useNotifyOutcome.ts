'use client';

import { createElement, Fragment, useCallback, type ReactNode } from 'react';
import { useToast } from '@/components/app';
import type { PluralEntry } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import type { SeatingChange } from '../model';
import type { NotifyOutcome } from '../server/host-api';

/** The families a change moved to another table (the server tells the same ones: movedUnits). */
export const movedIds = (change: SeatingChange): string[] =>
  change.units.filter((u) => u.to && u.from?.number !== u.to.number).map((u) => u.id);

/**
 * What a send did: sent now, failed (its credit went back), or still to go (a later try, the next
 * batch). The first batch can also carry older messages, so no count passes what this send queued.
 */
export function sendCounts(r: { queued: number; sent: number; failed: number }): {
  sent: number;
  failed: number;
  waiting: number;
} {
  const queued = Math.max(0, r.queued);
  const failed = Math.min(Math.max(0, r.failed), queued);
  const sent = Math.min(Math.max(0, r.sent), queued - failed);
  return { sent, failed, waiting: queued - sent - failed };
}

/** A toast's lines, one under the other (no line: none). */
export function toastLines(lines: readonly (string | null | false | undefined)[]): ReactNode {
  const shown = lines.filter((l): l is string => !!l);
  if (!shown.length) return undefined;
  return createElement(
    Fragment,
    null,
    ...shown.map((l, i) => createElement('span', { key: i, className: 'block' }, l)),
  );
}

/**
 * The toast after the new table was sent on a re-seat: how many got it, how many didn't (and where to
 * see why), how many are still on their way. Never "sent" for a message WhatsApp refused.
 */
export function useSentToast(): (r: { queued: number; sent: number; failed: number }) => void {
  const { t, fmt, plural, number } = useUi();
  const { toast } = useToast();
  const n = t.eventDay.notified;
  const N = t.eventDay.notices;
  return useCallback(
    (r) => {
      const { sent, failed, waiting } = sendCounts(r);
      const say = (entry: PluralEntry, k: number) => plural(entry, k, { n: number(k) });
      toast({
        variant: failed ? 'danger' : sent ? 'success' : 'default',
        title: sent ? say(n.sent, sent) : failed ? say(n.notSent, failed) : say(n.onTheWay, waiting),
        description: toastLines([
          sent && failed ? say(n.notSent, failed) : null,
          failed ? fmt(n.failedHint, { button: N.button }) : null,
          waiting && (sent || failed) ? say(N.waiting, waiting) : null,
        ]),
      });
    },
    [n, N, fmt, number, plural, toast],
  );
}

/**
 * Tells the host what became of the message a re-seat (or its undo) asked for: sent from the system's
 * number, or why not. Returns the families the host should tell from their own WhatsApp (the caller
 * opens the notices dialog on them): the system's number can't send table numbers yet, or the credits
 * ran out.
 */
export function useNotifyOutcome(): (
  outcome: NotifyOutcome | null | undefined,
  change: SeatingChange,
) => string[] | null {
  const { t } = useUi();
  const { toast } = useToast();
  const sentToast = useSentToast();
  const n = t.eventDay.notified;
  const notPublished = t.eventDay.notices.errors.not_published;
  return useCallback(
    (outcome, change) => {
      if (!outcome) return null;
      if (outcome.via === 'manual') return outcome.unitIds.length ? outcome.unitIds : null;
      if ('error' in outcome) {
        if (outcome.error === 'credits') {
          toast({ variant: 'danger', title: n.credits });
          const ids = movedIds(change);
          return ids.length ? ids : null;
        }
        toast({ variant: 'danger', title: outcome.error === 'nobody' ? n.none : notPublished });
        return null;
      }
      sentToast(outcome);
      return null;
    },
    [n, notPublished, sentToast, toast],
  );
}
