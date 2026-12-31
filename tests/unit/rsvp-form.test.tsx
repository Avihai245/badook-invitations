// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictEntries, t } from '@/features/invitations/i18n/dictionary';
import { setGuest } from '@/features/invitations/renderer/guest.client';
import { LOCALES } from '@/features/invitations/contracts/types';
import { RSVP_NOTES, showsAnswersNote } from '@/features/invitations/sections/rsvp/notes';
import {
  RsvpForm,
  fitStoredReply,
  type RsvpFormConfig,
} from '@/features/invitations/sections/rsvp/RsvpForm.client';
import { RSVP_KEYS } from '@/features/invitations/sections/rsvp/strings';

// The guest's side of the RSVP form: where a reply is remembered, the site's samples, the privacy note.

const config = (slug: string): RsvpFormConfig => ({
  slug,
  locale: 'he',
  intl: 'he-IL',
  strings: dictEntries('he', RSVP_KEYS),
  notes: RSVP_NOTES.he,
  askChildren: false,
  maxAdults: 2,
  maxChildren: 0,
  requirePhone: false,
  requireEmail: false,
  askEmail: false,
  nameFormat: 'full',
  askMessage: false,
  perAttendeeDetails: false,
  dietary: { enabled: false, options: [], note: null },
  customQuestions: [],
  messageLabel: '',
  successMessage: 'תודה, נתראה!',
  declineMessage: 'חבל!',
  closedMessage: '',
  calendar: null,
  submitMode: 'api',
});

let now = 1_790_000_000_000;
let sent: Record<string, unknown>[] = [];

function answer(body: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return { json: async () => body } as Response;
    }),
  );
}

/** Coming, with the name typed (or prefilled), sent well after the form appeared. */
async function replyYes(name?: string) {
  fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
  // how many adults: the guest's own choice (the form starts at 0)
  fireEvent.click(screen.getAllByRole('button', { name: t('he', 'rsvp.increase') })[0]!);
  if (name)
    fireEvent.change(screen.getByLabelText(new RegExp(t('he', 'rsvp.fullName'))), {
      target: { value: name },
    });
  now += 10_000;
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.submit') }));
  });
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  window.localStorage.clear();
  sent = [];
});
afterEach(() => {
  cleanup();
  act(() => setGuest(null));
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('RSVP form', () => {
  it('without details per guest asks the one answering for a name and a phone, plainly', () => {
    render(<RsvpForm config={config('plain-details')} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect(screen.getByLabelText(new RegExp(t('he', 'rsvp.fullName')))).toBeTruthy();
    expect(screen.getByLabelText(new RegExp(t('he', 'rsvp.phone')))).toBeTruthy();
    // no heading of a list of guests, no "guest 1" card: the hosts turned that off
    expect(screen.queryByText(t('he', 'rsvp.adultDetails'))).toBeNull();
    expect(screen.queryByText(t('he', 'rsvp.person', { n: 1 }))).toBeNull();
    expect(document.querySelector('.person')).toBeNull();
  });

  it('with details per guest lists every adult under its heading', () => {
    render(<RsvpForm config={{ ...config('per-guest'), perAttendeeDetails: true }} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect(screen.getByText(t('he', 'rsvp.adultDetails'))).toBeTruthy();
    expect(document.querySelectorAll('.person')).toHaveLength(1);
  });

  it('says where the reply goes, with the privacy policy', () => {
    render(<RsvpForm config={config('privacy-note')} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.no')));
    expect(screen.getByText(RSVP_NOTES.he.privacy, { exact: false })).toBeTruthy();
    expect(screen.getByRole('link', { name: RSVP_NOTES.he.privacyLink }).getAttribute('href')).toBe(
      '/privacy',
    );
  });

  it('a sample invitation: the usual thank-you, a note that nothing was sent, and nothing remembered', async () => {
    answer({ ok: true, responseId: 'r-demo', editToken: 'x'.repeat(43), demo: true });
    render(<RsvpForm config={config('demo-sample')} />);
    await replyYes('דנה לוי');
    expect(await screen.findByText('תודה, נתראה!')).toBeTruthy();
    expect(screen.getByText(RSVP_NOTES.he.demo)).toBeTruthy();
    expect(window.localStorage.getItem('rsvp:demo-sample')).toBeNull();
  });

  it("a personal link's reply is remembered for that guest only — never another guest's edit token", async () => {
    // the same browser answered through the general link before
    window.localStorage.setItem(
      'rsvp:shared-browser',
      JSON.stringify({ responseId: 'r-general', editToken: 'general-token-0123456789' }),
    );
    act(() =>
      setGuest({ token: 'GuestTokenBBBBBBBB', name: 'יוסף כהן', phone: '+972527654321', partySize: 1 }),
    );
    answer({ ok: true, responseId: 'r-yossef', editToken: 'yossef-token-0123456789' });
    render(<RsvpForm config={config('shared-browser')} />);
    expect(screen.queryByText(t('he', 'rsvp.alreadyReplied'))).toBeNull();
    await replyYes();
    await screen.findByText('תודה, נתראה!');
    expect(sent[0]).toMatchObject({ guestToken: 'GuestTokenBBBBBBBB' });
    expect(sent[0]).not.toHaveProperty('editToken');
    expect(JSON.parse(window.localStorage.getItem('rsvp:shared-browser:GuestTokenBBBBBBBB')!)).toMatchObject({
      responseId: 'r-yossef',
      editToken: 'yossef-token-0123456789',
    });
    expect(JSON.parse(window.localStorage.getItem('rsvp:shared-browser')!)).toMatchObject({
      responseId: 'r-general',
    });
  });
});

// A guest answered, then the hosts changed the form (no children, fewer adults, a dietary option or a
// question taken away). Editing the reply refills only what the form still asks; and a refusal on a
// field the form doesn't show (a page opened before the change) is said by Send, never silent.
type Draft = Parameters<typeof fitStoredReply>[0];
type Form = Parameters<typeof fitStoredReply>[1];

const answeredYes: Draft = {
  attending: true,
  answers: { shuttle: 'tlv', parking: true, gone: 'x' },
  message: 'מזל טוב',
  adults: [
    { fullName: 'דנה לוי', phone: '0501234567', dietary: ['vegan', 'nut_allergy'], dietaryNotes: 'קשיו' },
    { fullName: 'תום לוי', dietary: ['vegan', 'other_allergy'], dietaryNotes: 'סומסום' },
    { fullName: 'רוני לוי', dietary: ['none'] },
  ],
  children: [
    { fullName: 'נועם', age: 6, dietary: ['kids_meal'] },
    { fullName: 'מאיה', age: 3 },
  ],
};
const asked: Form = {
  askChildren: true,
  maxAdults: 4,
  maxChildren: 4,
  nameFormat: 'full',
  dietary: {
    enabled: true,
    options: ['none', 'vegan', 'nut_allergy', 'other_allergy', 'kids_meal'],
    note: null,
  },
  customQuestions: [
    {
      id: 'shuttle',
      type: 'select',
      required: false,
      label: 'הסעה?',
      options: [
        { value: 'jlm', label: 'ירושלים' },
        { value: 'tlv', label: 'תל אביב' },
      ],
    },
    { id: 'parking', type: 'boolean', required: false, label: 'חניה?' },
  ],
};
const fitted = (over: Partial<Form>, party: number | null = null) => {
  const d = fitStoredReply(answeredYes, { ...asked, ...over }, party);
  if (!d.attending) throw new Error('a yes stays a yes');
  return d;
};

describe('fitting a stored reply to the form as it is now', () => {
  it('keeps a reply that still fits as it was (answers to questions that are gone dropped)', () => {
    const d = fitted({});
    expect(d.adults).toEqual(answeredYes.attending && answeredYes.adults);
    expect(d.children).toEqual([
      { fullName: 'נועם', age: 6, dietary: ['kids_meal'] },
      { fullName: 'מאיה', age: 3, dietary: [] },
    ]);
    expect(d.answers).toEqual({ shuttle: 'tlv', parking: true });
    expect(d.message).toBe('מזל טוב');
  });

  it('caps the adults at the new maximum and drops the children once they are not asked', () => {
    const d = fitted({ maxAdults: 2, askChildren: false, maxChildren: 0 });
    expect(d.adults.map((p) => p.fullName)).toEqual(['דנה לוי', 'תום לוי']);
    expect(d.children).toEqual([]);
  });

  it('caps the children at the new maximum; a personal link at the people the guest was invited with', () => {
    expect(fitted({ maxChildren: 1 }).children.map((c) => c.fullName)).toEqual(['נועם']);
    // invited as 4: the 3 adults first, then one child
    const four = fitted({}, 4);
    expect([four.adults.length, four.children.length]).toEqual([3, 1]);
    const two = fitted({}, 2);
    expect([two.adults.length, two.children.length]).toEqual([2, 0]);
  });

  it('drops dietary choices no longer offered — all of them once not asked — and allergy notes with their allergy', () => {
    const d = fitted({ dietary: { enabled: true, options: ['none', 'nut_allergy'], note: null } });
    expect(d.adults.map((p) => [p.dietary, p.dietaryNotes])).toEqual([
      [['nut_allergy'], 'קשיו'],
      [[], undefined],
      [['none'], undefined],
    ]);
    expect(d.children.map((c) => c.dietary)).toEqual([[], []]);
    const off = fitted({ dietary: { enabled: false, options: asked.dietary.options, note: null } });
    expect([...off.adults, ...off.children].every((p) => !p.dietary?.length && !p.dietaryNotes)).toBe(true);
  });

  it('drops answers that no longer fit their question: an option taken away, another kind of question', () => {
    const d = fitted({
      customQuestions: [
        {
          id: 'shuttle',
          type: 'select',
          required: true,
          label: 'הסעה?',
          options: [{ value: 'jlm', label: 'ירושלים' }],
        },
        { id: 'parking', type: 'text', required: false, label: 'חניה?' },
      ],
    });
    expect(d.answers).toEqual({});
  });

  it('carries a name across a change of name format', () => {
    expect(fitted({ nameFormat: 'split' }).adults[0]).toMatchObject({ firstName: 'דנה', lastName: 'לוי' });
    const split: Draft = { ...answeredYes, adults: [{ firstName: 'דנה', lastName: 'לוי' }] } as Draft;
    const back = fitStoredReply(split, asked);
    expect(back.attending && back.adults[0]?.fullName).toBe('דנה לוי');
  });

  it('a decline keeps its contact', () => {
    const no: Draft = {
      attending: false,
      answers: {},
      message: null,
      contact: { fullName: 'דנה', phone: '050' },
    };
    expect(fitStoredReply(no, { ...asked, askChildren: false })).toEqual(no);
  });
});

describe('RSVP form: editing a reply after the hosts changed the form', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  const remember = (slug: string, draft: Draft) =>
    window.localStorage.setItem(
      `rsvp:${slug}`,
      JSON.stringify({ responseId: 'r-1', editToken: 'edit-token-0123456789', draft }),
    );
  const send = async () => {
    now += 10_000;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.submit') }));
    });
  };

  it('refills only what the form still asks, and the edit goes through', async () => {
    remember('changed-form', answeredYes);
    answer({ ok: true, responseId: 'r-1', editToken: 'edit-token-0123456789' });
    render(
      <RsvpForm
        config={{
          ...config('changed-form'),
          perAttendeeDetails: true,
          maxAdults: 2,
          askChildren: false,
          dietary: { enabled: true, options: ['none', 'nut_allergy'], note: null },
          customQuestions: [{ id: 'parking', type: 'boolean', required: false, label: 'חניה?' }],
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.alreadyReplied') }));
    // two adults' cards, no child's card, no chip the form doesn't offer
    expect(document.querySelectorAll('.person')).toHaveLength(2);
    expect(screen.queryByText(t('he', 'rsvp.child', { n: 1 }))).toBeNull();
    expect(document.querySelector('input[value="vegan"]')).toBeNull();
    expect(screen.getByDisplayValue('קשיו')).toBeTruthy();
    await send();
    expect(await screen.findByText('תודה, נתראה!')).toBeTruthy();
    expect(sent[0]).toMatchObject({
      editToken: 'edit-token-0123456789',
      answers: { parking: true },
      children: [],
    });
    const adults = sent[0]!.adults as { fullName: string; dietary: string[] }[];
    expect(adults.map((p) => [p.fullName, p.dietary])).toEqual([
      ['דנה לוי', ['nut_allergy']],
      ['תום לוי', []],
    ]);
  });

  it("a personal link's request to bring more people comes back with the edit", async () => {
    act(() =>
      setGuest({ token: 'GuestTokenCCCCCCCC', name: 'יוסף כהן', phone: '+972527654321', partySize: 1 }),
    );
    window.localStorage.setItem(
      'rsvp:more-people:GuestTokenCCCCCCCC',
      JSON.stringify({
        responseId: 'r-2',
        editToken: 'more-token-0123456789',
        draft: {
          attending: true,
          answers: {},
          message: null,
          adults: [{ fullName: 'יוסף כהן', phone: '0527654321' }],
          children: [],
          extraRequested: 2,
        },
      }),
    );
    answer({ ok: true, responseId: 'r-2', editToken: 'more-token-0123456789' });
    render(<RsvpForm config={config('more-people')} />);
    fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.alreadyReplied') }));
    await send();
    expect(await screen.findByText('תודה, נתראה!')).toBeTruthy();
    expect(sent[0]).toMatchObject({ editToken: 'more-token-0123456789', extraRequested: 2 });
  });

  it('a refusal on something no field shows (the page opened before the change) is said by Send', async () => {
    answer({ ok: false, code: 'invalid', fieldErrors: { children: 'שדה חובה', 'a0.dietary': 'שדה חובה' } });
    render(<RsvpForm config={config('stale-page')} />);
    await replyYes('דנה לוי');
    const alert = screen.getByTestId('rsvp-form-error');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toBe(t('he', 'rsvp.error.changed'));
    expect(screen.queryByText('תודה, נתראה!')).toBeNull();
    // a refusal the form can show stays at its field, without the message
    answer({ ok: false, code: 'invalid', fieldErrors: { 'a0.phone': t('he', 'rsvp.error.phone') } });
    await send();
    expect(screen.queryByTestId('rsvp-form-error')).toBeNull();
    const phone = screen.getByLabelText(new RegExp(t('he', 'rsvp.phone')));
    expect(phone.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(phone.getAttribute('aria-describedby')!)?.textContent).toBe(
      t('he', 'rsvp.error.phone'),
    );
  });
});

describe('RSVP form: the custom questions', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('a required question says so like every other field, and answering it clears the error', async () => {
    answer({ ok: true, responseId: 'r-q', editToken: 'q-token-0123456789' });
    render(
      <RsvpForm
        config={{
          ...config('questions'),
          customQuestions: [
            { id: 'song', type: 'text', required: true, label: 'איזה שיר?' },
            { id: 'parking', type: 'boolean', required: true, label: 'צריכים חניה?' },
          ],
        }}
      />,
    );
    await replyYes('דנה לוי');
    expect(sent).toHaveLength(0);
    const song = screen.getByLabelText(/איזה שיר/);
    const parking = screen.getByLabelText(/צריכים חניה/);
    for (const el of [song, parking]) {
      expect(el.getAttribute('aria-invalid')).toBe('true');
      const msg = document.getElementById(el.getAttribute('aria-describedby')!);
      expect(msg?.getAttribute('role')).toBe('alert');
      expect(msg?.textContent).toBe(t('he', 'rsvp.error.required'));
    }
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    fireEvent.change(song, { target: { value: 'Hallelujah' } });
    expect(song.getAttribute('aria-invalid')).toBeNull();
    expect(song.getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(parking);
    expect(parking.getAttribute('aria-invalid')).toBeNull();
    expect(document.querySelector('.field.err')).toBeNull();
    expect(screen.queryAllByRole('alert')).toHaveLength(0);
  });
});

// What the hosts' counts read is what the guest chose: a select starts on "choose an answer" (an option
// nobody picked was counted as theirs — a shuttle seat, a meal); a yes/no left unticked is sent as "no",
// told apart from a reply that never had the question.
describe('RSVP form: the answers the guest gives', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  const questions = (required: boolean): RsvpFormConfig['customQuestions'] => [
    {
      id: 'shuttle',
      type: 'select',
      required,
      label: 'צריכים הסעה?',
      options: [
        { value: 'tlv', label: 'מתל אביב' },
        { value: 'haifa', label: 'מחיפה' },
      ],
    },
    { id: 'stay', type: 'boolean', required: false, label: 'נשארים ללון?' },
  ];

  it('a select starts unchosen; left so, it sends no answer — and an unticked yes/no sends "no"', async () => {
    answer({ ok: true, responseId: 'r-a', editToken: 'a-token-0123456789' });
    render(<RsvpForm config={{ ...config('answers-untouched'), customQuestions: questions(false) }} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    const shuttle = screen.getByLabelText(/צריכים הסעה/) as HTMLSelectElement;
    expect(shuttle.value).toBe('');
    expect(shuttle.options[0]?.textContent).toBe(t('he', 'rsvp.choose'));
    await replyYes('דנה לוי');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.answers).toEqual({ stay: false });
  });

  it('sends what the guest picked', async () => {
    answer({ ok: true, responseId: 'r-b', editToken: 'b-token-0123456789' });
    render(<RsvpForm config={{ ...config('answers-chosen'), customQuestions: questions(false) }} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    fireEvent.change(screen.getByLabelText(/צריכים הסעה/), { target: { value: 'haifa' } });
    fireEvent.click(screen.getByLabelText(/נשארים ללון/));
    await replyYes('דנה לוי');
    expect(sent[0]!.answers).toEqual({ shuttle: 'haifa', stay: true });
  });

  it('a required select is chosen, not taken from its first option', async () => {
    answer({ ok: true, responseId: 'r-c', editToken: 'c-token-0123456789' });
    render(<RsvpForm config={{ ...config('answers-required'), customQuestions: questions(true) }} />);
    await replyYes('דנה לוי');
    expect(sent).toHaveLength(0);
    const shuttle = screen.getByLabelText(/צריכים הסעה/);
    expect(shuttle.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(shuttle, { target: { value: 'tlv' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.submit') }));
    });
    expect(sent[0]!.answers).toEqual({ shuttle: 'tlv', stay: false });
  });

  it('"choose an answer" is in every language', () => {
    for (const l of LOCALES) {
      const text = t(l, 'rsvp.choose');
      expect(text.trim(), l).toBeTruthy();
      if (l !== 'en') expect(text, l).not.toBe(t('en', 'rsvp.choose'));
    }
  });
});

// A personal link (?g=): the form starts from the guest the hosts listed. The live language switch renders
// the form again (a remount: it starts from the draft kept in memory); a reload shows the guest kept for
// the visit first and the server's fresh details next — renamed since, or gone.
describe('RSVP form: a personal link', () => {
  const michal = {
    token: 'GuestTokenMMMMMMMM',
    name: 'מיכל אברהם',
    phone: '+972501111111',
    partySize: 2,
  };
  const inEnglish = (slug: string): RsvpFormConfig => ({
    ...config(slug),
    locale: 'en',
    intl: 'en-US',
    strings: dictEntries('en', RSVP_KEYS),
    notes: RSVP_NOTES.en,
  });
  const field = (key: Parameters<typeof t>[1], locale: 'he' | 'en' = 'he') =>
    screen.getByLabelText(new RegExp(t(locale, key))) as HTMLInputElement;
  const bringMore = () => screen.getByTestId('rsvp-bring-more');

  it('a language switch keeps the request to bring more people, with the rest of the draft', async () => {
    act(() => setGuest(michal));
    const he = render(<RsvpForm config={config('lang-switch')} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    const more = within(screen.getAllByRole('group', { name: t('he', 'rsvp.adults') })[0]!);
    // the count starts at 0: the first "+" is the one answering, the second brings the party to 2
    fireEvent.click(more.getByRole('button', { name: t('he', 'rsvp.increase') }));
    fireEvent.click(more.getByRole('button', { name: t('he', 'rsvp.increase') }));
    fireEvent.change(field('rsvp.fullName'), { target: { value: 'מיכל ודני' } });
    const plus = within(bringMore()).getByRole('button', { name: t('he', 'rsvp.increase') });
    fireEvent.click(plus);
    fireEvent.click(plus);
    expect(bringMore().querySelector('output')?.textContent).toBe('2');

    he.unmount();
    answer({ ok: true, responseId: 'r-m', editToken: 'michal-token-0123456789' });
    render(<RsvpForm config={inEnglish('lang-switch')} />);
    expect(field('rsvp.fullName', 'en').value).toBe('מיכל ודני');
    expect(bringMore().querySelector('output')?.textContent).toBe('2');
    expect(screen.getByText(t('en', 'rsvp.bringMoreHint'))).toBeTruthy();
    now += 10_000;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('en', 'rsvp.submit') }));
    });
    expect(sent[0]).toMatchObject({ guestToken: michal.token, extraRequested: 2 });
  });

  it('a guest the hosts renamed: the fields the link filled follow; what the guest typed stays', () => {
    act(() => setGuest(michal));
    render(<RsvpForm config={config('renamed-full')} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect(field('rsvp.fullName').value).toBe('מיכל אברהם');
    expect(field('rsvp.phone').value).toBe('0501111111');

    // the server's fresh details: a new name and phone, after the kept ones
    act(() => setGuest({ ...michal, name: 'מיכל אברהם-לוי', phone: '+972502222222' }));
    expect(field('rsvp.fullName').value).toBe('מיכל אברהם-לוי');
    expect(field('rsvp.phone').value).toBe('0502222222');

    fireEvent.change(field('rsvp.fullName'), { target: { value: 'מיכלי' } });
    act(() => setGuest({ ...michal, name: 'מיכל לוי', phone: '+972503333333' }));
    expect(field('rsvp.fullName').value).toBe('מיכלי');
    expect(field('rsvp.phone').value).toBe('0503333333');

    // the "not coming" contact the same way
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.no')));
    expect(field('rsvp.fullName').value).toBe('מיכל לוי');
    fireEvent.change(field('rsvp.phone'), { target: { value: '0549999999' } });
    act(() => setGuest({ ...michal, name: 'מיכל כהן', phone: '+972504444444' }));
    expect(field('rsvp.fullName').value).toBe('מיכל כהן');
    expect(field('rsvp.phone').value).toBe('0549999999');
  });

  it('first and last name follow together, and stay together once the guest typed over one', () => {
    act(() => setGuest(michal));
    render(<RsvpForm config={{ ...config('renamed-split'), nameFormat: 'split' }} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect([field('rsvp.firstName').value, field('rsvp.lastName').value]).toEqual(['מיכל', 'אברהם']);
    act(() => setGuest({ ...michal, name: 'מיכל אברהם-לוי' }));
    expect([field('rsvp.firstName').value, field('rsvp.lastName').value]).toEqual(['מיכל', 'אברהם-לוי']);
    fireEvent.change(field('rsvp.firstName'), { target: { value: 'מיכלי' } });
    act(() => setGuest({ ...michal, name: 'מיכל לוי' }));
    expect([field('rsvp.firstName').value, field('rsvp.lastName').value]).toEqual(['מיכלי', 'אברהם-לוי']);
  });

  it('the fresh details win over a draft from before a language switch, too', () => {
    act(() => setGuest(michal));
    const first = render(<RsvpForm config={config('renamed-switch')} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    first.unmount();
    // the switch and the server's answer come in the same render
    act(() => setGuest({ ...michal, name: 'מיכל אברהם-לוי' }));
    render(<RsvpForm config={inEnglish('renamed-switch')} />);
    expect(field('rsvp.fullName', 'en').value).toBe('מיכל אברהם-לוי');
  });

  it('a guest the hosts deleted: their details and party size go; what the guest typed stays', () => {
    act(() => setGuest(michal));
    render(<RsvpForm config={config('deleted-guest')} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    // the guest never sees the invited count; it shows only as the point "bring more" opens at
    const more = within(screen.getAllByRole('group', { name: t('he', 'rsvp.adults') })[0]!);
    fireEvent.click(more.getByRole('button', { name: t('he', 'rsvp.increase') }));
    fireEvent.click(more.getByRole('button', { name: t('he', 'rsvp.increase') }));
    expect(bringMore()).toBeTruthy();
    fireEvent.change(field('rsvp.phone'), { target: { value: '0549999999' } });
    act(() => setGuest(null));
    expect(field('rsvp.fullName').value).toBe('');
    expect(field('rsvp.phone').value).toBe('0549999999');
    expect(screen.queryByTestId('rsvp-bring-more')).toBeNull();
  });
});

describe('RSVP form: how many come', () => {
  const guest = (partySize: number) =>
    act(() => setGuest({ token: 'GuestTokenCCCCCCCC', name: 'רות לוי', phone: '+972521234567', partySize }));
  const count = (i: number) => Number(document.querySelectorAll('.stepper output')[i]?.textContent ?? 'NaN');
  const withKids = (slug: string, allowMoreGuests: boolean): RsvpFormConfig => ({
    ...config(slug),
    askChildren: true,
    maxAdults: 4,
    maxChildren: 4,
    allowMoreGuests,
  });
  const press = (which: 0 | 1, times: number) => {
    for (let i = 0; i < times; i++)
      fireEvent.click(screen.getAllByRole('button', { name: t('he', 'rsvp.increase') })[which]!);
  };

  it('limited (as so far): a guest invited for 2 stops at 2, and asks to bring more; the number is never shown', () => {
    guest(2);
    render(<RsvpForm config={withKids('limited', false)} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect(screen.queryByTestId('rsvp-invited-for')).toBeNull();
    expect(document.body.textContent).not.toContain('ההזמנה היא');
    press(0, 6);
    expect(count(0)).toBe(2);
    expect(screen.getByTestId('rsvp-bring-more')).toBeTruthy();
  });

  it('no limit: a guest invited alone counts the whole family, with no request and no "invited for"', async () => {
    guest(1);
    answer({ ok: true, responseId: 'r-family', editToken: 'family-token-0123456789' });
    render(<RsvpForm config={withKids('open', true)} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect(screen.queryByTestId('rsvp-invited-for')).toBeNull();
    press(0, 6); // 6 adults (from 0)
    press(1, 3); // 3 children
    expect([count(0), count(1)]).toEqual([6, 3]);
    expect(screen.queryByTestId('rsvp-bring-more')).toBeNull();
    fireEvent.change(screen.getByLabelText(new RegExp(t('he', 'rsvp.fullName'))), {
      target: { value: 'רות לוי' },
    });
    now += 10_000;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.submit') }));
    });
    expect(sent[0]).toMatchObject({ guestToken: 'GuestTokenCCCCCCCC' });
    expect((sent[0]!.adults as unknown[]).length).toBe(6);
    expect((sent[0]!.children as unknown[]).length).toBe(3);
    expect(sent[0]).not.toHaveProperty('extraRequested');
  });

  it('starts at 0: never the number the guest was invited with, and asks them to choose', async () => {
    guest(4);
    answer({ ok: true, responseId: 'r-x', editToken: 'x-token-0123456789abcdef' });
    render(<RsvpForm config={withKids('zero', false)} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    expect([count(0), count(1)]).toEqual([0, 0]);
    fireEvent.change(screen.getByLabelText(new RegExp(t('he', 'rsvp.fullName'))), {
      target: { value: 'רות לוי' },
    });
    now += 10_000;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('he', 'rsvp.submit') }));
    });
    // not sent: they are asked how many
    expect(sent).toEqual([]);
    expect(screen.getByTestId('rsvp-count-error').textContent).toBe(t('he', 'rsvp.error.count'));
    // only that: not also "couldn't save, refresh the page", and the focus is where they choose
    expect(screen.queryByText(t('he', 'rsvp.error.changed'))).toBeNull();
    expect(document.activeElement).toBe(screen.getAllByRole('button', { name: t('he', 'rsvp.increase') })[0]);
    press(0, 1);
    expect(count(0)).toBe(1);
    expect(screen.queryByTestId('rsvp-count-error')).toBeNull();
  });

  it('a "yes" from a WhatsApp button keeps "coming" chosen, but not the count it assumed', () => {
    act(() =>
      setGuest({
        token: 'GuestTokenDDDDDDDD',
        name: 'נטע רוסמן',
        phone: '+972521234567',
        partySize: 5,
        answer: { attending: true, adults: 5, children: 0 },
      }),
    );
    render(<RsvpForm config={withKids('whatsapp-yes', false)} />);
    expect((screen.getByLabelText(t('he', 'rsvp.yes')) as HTMLInputElement).checked).toBe(true);
    expect([count(0), count(1)]).toEqual([0, 0]);
  });

  it('no limit on the general link: past the section’s maximum', () => {
    render(<RsvpForm config={withKids('open-general', true)} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.yes')));
    press(0, 10);
    expect(count(0)).toBe(10);
  });
});

// Version 2 of the legal documents: the extra line on who sees the answers. The page is cached, so the flag
// comes in the form's config (the server data the page computes); without it the form is as it was.
describe('RSVP form: the line on who sees the answers (legal documents, version 2)', () => {
  const asks = (over: Partial<RsvpFormConfig>): RsvpFormConfig => ({
    ...config('answers-note'),
    requirePhone: true,
    ...over,
  });
  const note = () => screen.queryByTestId('rsvp-answers-note');

  it('shows with a custom question, names the hosts, and links to the privacy request form', () => {
    render(
      <RsvpForm
        config={asks({
          legalNotice: true,
          customQuestions: [{ id: 'q1', type: 'text', required: false, label: 'מה לשתות?' }],
        })}
      />,
    );
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.no')));
    expect(note()?.textContent).toContain(RSVP_NOTES.he.answers);
    expect(screen.getByRole('link', { name: RSVP_NOTES.he.answersLink }).getAttribute('href')).toBe(
      '/privacy-request',
    );
    // the existing note and its link to the policy are still there
    expect(screen.getByRole('link', { name: RSVP_NOTES.he.privacyLink }).getAttribute('href')).toBe(
      '/privacy',
    );
  });

  it('is not there without version 2, whatever the form asks', () => {
    render(
      <RsvpForm
        config={asks({
          customQuestions: [{ id: 'q1', type: 'text', required: false, label: 'מה לשתות?' }],
          askEmail: true,
        })}
      />,
    );
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.no')));
    expect(note()).toBeNull();
    expect(screen.getByText(RSVP_NOTES.he.privacy, { exact: false })).toBeTruthy();
  });

  it('is not there when the form asks only for what it requires', () => {
    render(<RsvpForm config={asks({ legalNotice: true })} />);
    fireEvent.click(screen.getByLabelText(t('he', 'rsvp.no')));
    expect(note()).toBeNull();
  });

  it('is decided by custom questions, dietary needs, and an optional email or phone', () => {
    const base = {
      legalNotice: true,
      customQuestions: [] as unknown[],
      askEmail: false,
      requireEmail: false,
      requirePhone: true,
      dietary: { enabled: false },
    };
    expect(showsAnswersNote(base)).toBe(false);
    expect(showsAnswersNote({ ...base, customQuestions: [{}] })).toBe(true);
    expect(showsAnswersNote({ ...base, dietary: { enabled: true } })).toBe(true);
    expect(showsAnswersNote({ ...base, askEmail: true })).toBe(true);
    expect(showsAnswersNote({ ...base, askEmail: true, requireEmail: true })).toBe(false);
    expect(showsAnswersNote({ ...base, requirePhone: false })).toBe(true);
    expect(showsAnswersNote({ ...base, legalNotice: false, customQuestions: [{}] })).toBe(false);
  });

  it('is written in every language of the invitation: literal, and not a copy of another', () => {
    const seen = new Set<string>();
    for (const l of LOCALES) {
      const { answers, answersLink } = RSVP_NOTES[l];
      expect(answers.trim(), l).toBeTruthy();
      expect(answersLink.trim(), l).toBeTruthy();
      expect(answers, l).not.toMatch(/\{\w+\}/);
      expect(seen.has(answers), l).toBe(false);
      seen.add(answers);
    }
    // the same keys everywhere
    for (const l of LOCALES)
      expect(Object.keys(RSVP_NOTES[l]).sort()).toEqual(Object.keys(RSVP_NOTES.en).sort());
    expect(RSVP_NOTES.he.answers).toContain('מארחים');
    expect(RSVP_NOTES.en.answers).toContain('hosts');
  });
});

// A personal link's "we'd like to bring more": the hosts approved it, so the guest is invited with them
// and they are counted as adults (owner_extra_decision). Editing the reply in that browser refilled the
// copy kept before the approval — one adult, the request — and sending it took the approved person
// off the count (council r12-n0).
describe('editing a reply whose "bring more" the hosts approved', () => {
  const askedMore: Draft = {
    attending: true,
    answers: {},
    message: null,
    adults: [{ fullName: 'שקד רז', phone: '0501234567' }],
    children: [],
    extraRequested: 1,
  };
  const split = { ...asked, nameFormat: 'split' as const };

  it('comes back with the approved people as adults, and no request left to send', () => {
    // invited as 1, asked for 1 more, approved: invited as 2
    const d = fitStoredReply(askedMore, split, 2);
    if (!d.attending) throw new Error('a yes stays a yes');
    expect(d.adults).toHaveLength(2);
    expect(d.adults[0]).toMatchObject({ firstName: 'שקד', lastName: 'רז', phone: '0501234567' });
    expect(d.adults[1]).toMatchObject({});
    expect(d.adults[1]?.firstName).toBeUndefined();
    expect(d.extraRequested ?? 0).toBe(0);
  });

  it('a request still waiting (or declined) comes back as it was', () => {
    const d = fitStoredReply(askedMore, split, 1);
    if (!d.attending) throw new Error('a yes stays a yes');
    expect(d.adults).toHaveLength(1);
    expect(d.extraRequested).toBe(1);
  });
});
