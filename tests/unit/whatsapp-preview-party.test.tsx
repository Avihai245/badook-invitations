// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MessagePreview } from '@/features/invitations/app/messages/shared';
import { UiProvider } from '@/lib/i18n/provider';

// The message preview of the invitation and the RSVP reminder: the guest set as invited alone gets the
// answer buttons, a guest with more people (or no count set) the same words without them.

afterEach(cleanup);

const values = {
  he: {
    hosts: 'נועה ואיתי',
    event: 'לחתונה',
    date: 'יום חמישי, 17 ביוני 2027',
    when: '19:00',
    phrase: 'לחתונה',
  },
};

const show = (kind: 'invitation' | 'reminder', buttons: boolean) =>
  render(
    <UiProvider locale="he">
      <MessagePreview
        kind={kind}
        values={values as never}
        languages={['he']}
        sampleName="דנה"
        buttons={buttons}
      />
    </UiProvider>,
  );

describe('the message preview by invited count', () => {
  for (const kind of ['invitation', 'reminder'] as const)
    it(`${kind}: one guest with the answer buttons, more than one the same words without them`, () => {
      const { container } = show(kind, true);
      const text = () => container.textContent ?? '';
      expect(screen.getByRole('radio', { name: 'מוזמן אחד' })).toBeTruthy();
      expect(text()).toContain('כפתורי התשובה נשלחים רק למי שמוגדר כמוזמן אחד');
      expect(text()).toMatch(/כן, אגיע|מגיע/);
      const first = text();
      fireEvent.click(screen.getByRole('radio', { name: 'יותר מאחד' }));
      expect(text()).toContain('לא הוגדר לו מספר מוזמנים');
      expect(text()).toContain('בקישור 👆');
      expect(text()).not.toContain('לחצו על אחד הכפתורים');
      expect(text()).not.toContain('בלחיצה על אחד הכפתורים');
      expect(text()).not.toMatch(/[—–]/);
      // the greeting and the details are the same words
      expect(text()).toContain('דנה');
      expect(first).not.toBe(text());
    });

  it('no choice when the message has no answer buttons', () => {
    show('invitation', false);
    expect(screen.queryByRole('radio', { name: 'מוזמן אחד' })).toBeNull();
    cleanup();
    show('event_reminder' as never, true);
    expect(screen.queryByRole('radio', { name: 'מוזמן אחד' })).toBeNull();
  });
});
