// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { ImportDialog } from '@/features/invitations/app/guests/ImportDialog';
import { LegalNoticesProvider } from '@/features/legal/notices/flag.client';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// Importing a guest file: what the host is told when the plan's limit stops it in the middle, the
// summary's plurals, and the rows with problems counted as rows.

const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  usePathname: () => '/app/invitations',
}));

const phone = (i: number) => `050${String(i).padStart(7, '0')}`;
/** A file as the browser gives it (jsdom's File can't be read back: its bytes are given here). */
function fileOf(text: string, name = 'guests.csv') {
  const file = new File([text], name, { type: 'text/csv' });
  const bytes = new TextEncoder().encode(text);
  Object.defineProperty(file, 'arrayBuffer', { value: async () => bytes.buffer });
  return file;
}
const csv = (rows: string[]) => fileOf(`שם,טלפון,מייל,כמות\n${rows.join('\n')}\n`);
const guests = (n: number) => Array.from({ length: n }, (_, i) => `אורח ${i + 1},${phone(i + 1)},,`);

function show(locale: 'he' | 'en' = 'he') {
  const onImported = vi.fn();
  const onClose = vi.fn();
  render(
    <UiProvider locale={locale}>
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <LegalNoticesProvider active={false}>
            <ImportDialog id="inv-1" maxGuests={1000} onClose={onClose} onImported={onImported} />
          </LegalNoticesProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
  const upload = async (file: File) => {
    fireEvent.change(screen.getByTestId('guest-file'), { target: { files: [file] } });
    await screen.findByTestId('import-preview');
  };
  return { im: dictFor(locale).guests.import, onImported, onClose, upload };
}

let fetch: ReturnType<typeof vi.fn>;
const answer = (status: number, body: object) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;
beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  refresh.mockReset();
  fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('importing a guest file', () => {
  // 1,200 guests on a plan of 1,000: the first batch went in, the second was refused — the dialog
  // closed with "1,000 added" and not a word about the other 200
  it('the plan’s limit in the middle: says what was added and what was not, with the way to the plans', async () => {
    const { upload, onImported } = show('he');
    await upload(csv(guests(1200)));
    fetch
      .mockResolvedValueOnce(answer(200, { ok: true, added: 1000, updated: 0, total: 1000 }))
      .mockResolvedValueOnce(answer(402, { ok: false, code: 'guest_limit', max: 1000, plan: 'pro' }));
    fireEvent.click(screen.getByRole('button', { name: 'ייבוא 1,200 מוזמנים' }));
    const alert = await screen.findByRole('alert');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(onImported).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('נוספו 1,000 מוזמנים, 0 עודכנו');
    expect(alert.textContent).toBe('200 מוזמנים לא יובאו: בחבילה שלכם אפשר עד 1,000 מוזמנים להזמנה. לחבילות');
    expect(screen.getByRole('link', { name: 'לחבילות' }).getAttribute('href')).toBe('/app/billing');
    // the list behind the dialog shows the 1,000 who went in; the dialog now closes, nothing to cancel
    expect(refresh).toHaveBeenCalled();
    // (the dialog's X is one; the footer's button is the other)
    expect(screen.getAllByRole('button', { name: 'סגירה' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'ביטול' })).toBeNull();
  });

  it('refused at once: nothing went in, the plan’s message as before', async () => {
    const { upload, onImported } = show('he');
    await upload(csv(guests(3)));
    fetch.mockResolvedValueOnce(answer(402, { ok: false, code: 'guest_limit', max: 150 }));
    fireEvent.click(screen.getByRole('button', { name: 'ייבוא 3 מוזמנים' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('בחבילה שלכם אפשר עד 150 מוזמנים להזמנה. שדרגו כדי להוסיף עוד. לחבילות');
    expect(screen.queryByRole('status')).toBeNull();
    expect(onImported).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it.each([
    ['he', 1, 0, 'נוסף מוזמן אחד, 0 עודכנו'],
    ['he', 1, 2, 'נוסף מוזמן אחד, 2 עודכנו'],
    ['he', 3, 1, 'נוספו 3 מוזמנים, אחד עודכן'],
    ['en', 1, 0, '1 guest added, 0 updated'],
    ['en', 2, 1, '2 guests added, 1 updated'],
  ] as const)('the summary in %s: %i added, %i updated', async (locale, added, updated, text) => {
    const { upload, onImported, im } = show(locale);
    await upload(csv(guests(added + updated)));
    fetch.mockResolvedValueOnce(answer(200, { ok: true, added, updated, total: added + updated }));
    fireEvent.click(
      screen.getByRole('button', {
        name: new RegExp(im.confirm.other.split('{n}')[0]!.trim() || im.confirm.one),
      }),
    );
    await waitFor(() => expect(onImported).toHaveBeenCalledWith(text));
  });

  // row 2 has a bad e-mail, a bad party size and a bad language: one row, not three
  it('the rows with problems are counted as rows; a value stands apart from the words before it', async () => {
    const { upload } = show('he');
    const file = fileOf(
      'שם,טלפון,מייל,כמות,שפה\n' +
        `דנה,${phone(1)},not-an-email,300,קלינגונית\n` +
        `רון,${phone(2)},,,\n` +
        `,058-1111111,,,\n` +
        `גיל,${phone(3)},bad,,\n`,
    );
    await upload(file);
    expect(screen.getByText('3 שורות לא ייובאו או ייובאו חלקית')).toBeTruthy();
    const items = [...document.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toContain(
      'שורה 2 — המייל לא תקין — ייובא בלי מייל (not-an-email) · הכמות לא תקינה — ייובא בלי כמות (300) · השפה לא מוכרת — ייובא בלי שפה (קלינגונית)',
    );
    expect(items).toContain('שורה 4 — אין שם (058-1111111)');
    // the space is outside the value's own direction (inside, an English value took it to its far end)
    for (const value of document.querySelectorAll('li bdi')) expect(value.textContent).toMatch(/^\(/);
  });
});
