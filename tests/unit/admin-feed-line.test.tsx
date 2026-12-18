import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ActivityItem } from '@/features/admin/activity';
import { adminDict } from '@/features/admin/i18n';
import { activityText, LineText } from '@/features/admin/ui/overview/Feed.client';
import { fmt, plural } from '@/lib/i18n/app';

// The console's live feed (features/admin/ui/overview/Feed.client.tsx): names and titles inside a
// Hebrew line keep their own direction, so a name that ends in Latin letters or digits doesn't join the
// sentence around it ("M91 owner העניק ל־לקוחה84ezpr את חבילת Pro במתנה" read in order).

const ui = {
  t: adminDict('he'),
  fmt,
  plural: (entry: Parameters<typeof plural>[1], n: number, vars?: Record<string, string | number>) =>
    plural('he', entry, n, vars),
  number: (n: number) => String(n),
  money: (n: number) => `₪${n}`,
  dir: 'rtl' as const,
};

const item = (over: Partial<ActivityItem>): ActivityItem => ({
  id: 'x:1',
  kind: 'team_action',
  at: '2026-12-13T10:00:00Z',
  actor: null,
  subject: null,
  amount: null,
  userId: null,
  invitationId: null,
  ticketId: null,
  ...over,
});

const line = (it: ActivityItem) => renderToStaticMarkup(<LineText text={activityText(it, ui)} />);

describe('a line of the live feed', () => {
  it('sets each name, title and plan apart from the Hebrew around it', () => {
    expect(
      line(
        item({
          actor: 'M91 owner',
          subject: 'לקוחה84ezpr',
          detail: { action: 'users.plan_gift', plan: 'pro' },
        }),
      ),
    ).toBe('<bdi>M91 owner</bdi> העניק ל־<bdi>לקוחה84ezpr</bdi> את חבילת <bdi>Pro</bdi> במתנה');
    expect(line(item({ kind: 'invitation_created', subject: 'Noa & Itay 2027', actor: 'דנה' }))).toBe(
      'הזמנה חדשה: <bdi>Noa &amp; Itay 2027</bdi> · <bdi>דנה</bdi>',
    );
  });

  it('reads as before for a screen reader or a search: no hidden characters on the page', () => {
    const html = line(item({ kind: 'signup', actor: 'דנה בדיקה', detail: { source: 'signup' } }));
    expect(html).toBe('הרשמה חדשה: <bdi>דנה בדיקה</bdi> · במייל');
    expect(html).not.toMatch(/[\u2066-\u2069]/);
  });
});
