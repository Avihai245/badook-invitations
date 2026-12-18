// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AreaHelp, Dialog, HintProvider, InfoTip, ModalScope } from '@/components/app';
import { HelpFor } from '@/features/invitations/app/HelpFor';
import { createHelpHide } from '@/features/invitations/app/gallery/PreviewDialog';
import { offersAi } from '@/features/invitations/app/gallery/TemplateGallery';
import { SectionsSheet } from '@/features/invitations/editor/SectionsSheet';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import { useEscapeBack } from '@/features/seating/ui/useEscapeBack';
import { AskAssistant } from '@/features/support/AskAssistant.client';
import { SUPPORT_OPEN, type SupportOpenDetail } from '@/features/support/open';
import { fmt } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The "?" cards and ⓘ bubbles (components/app/Hint): named dialogs opened by buttons named after what
// they explain; their footer ("in the guide", "ask the assistant") never opens the help panel behind a
// modal; on the seating screen one Esc closes the card and nothing else; and the gallery's and the
// preview's cards name the buttons the preview really ends with.

const ID = '11111111-1111-4111-8111-111111111111';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => `/app/invitations/${ID}/edit`,
}));
// the sheet's rail, as far as its "?" goes (the real one needs the whole editor around it)
vi.mock('@/features/invitations/editor/Rail', async () => {
  const { HelpFor } = await import('@/features/invitations/app/HelpFor');
  return { Rail: () => <HelpFor area="rail" /> };
});

const he = dictFor('he');

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => cleanup());

function show(ui: ReactNode, locale: 'he' | 'en' = 'he') {
  return render(
    <UiProvider locale={locale}>
      <HintProvider areaFooter={<AskAssistant />}>{ui}</HintProvider>
    </UiProvider>,
  );
}

/** The help panel's openings (openHelp / openSupport), as the panel hears them. */
function panelOpenings(order: string[] = []) {
  const heard: SupportOpenDetail[] = [];
  const listen = (e: Event) => {
    heard.push((e as CustomEvent<SupportOpenDetail>).detail);
    order.push('panel');
  };
  window.addEventListener(SUPPORT_OPEN, listen);
  return { heard, stop: () => window.removeEventListener(SUPPORT_OPEN, listen) };
}

describe('a "?" card and an ⓘ bubble, to a screen reader', () => {
  it('the "?" buttons are named by the area they explain, and the card by its title', () => {
    // the editor's bar, its rail and two section panels: four "?" on one screen, four names
    show(
      <>
        <HelpFor area="editor" />
        <HelpFor area="rail" />
        <HelpFor area="sectionMotion" />
        <HelpFor area="sectionColors" />
      </>,
    );
    const titles = (['editor', 'rail', 'sectionMotion', 'sectionColors'] as const).map(
      (a) => he.help[a].title,
    );
    const names = screen.getAllByTestId('area-help').map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(titles);
    expect(screen.queryByRole('button', { name: he.common.helpLabel })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: he.help.rail.title }));
    const card = screen.getByRole('dialog', { name: he.help.rail.title });
    expect(within(card).getByText(he.help.rail.items.add.label)).toBeTruthy();
  });

  it('no two areas share a title, so no two "?" share a name — in Hebrew and in English', () => {
    for (const locale of ['he', 'en'] as const) {
      const titles = Object.values(dictFor(locale).help).map((h) => h.title);
      expect(new Set(titles).size).toBe(titles.length);
    }
  });

  it('its list, which scrolls when long, is reached by the keyboard: focusable, named by the title (m99-d1)', async () => {
    show(<HelpFor area="list" />);
    fireEvent.click(screen.getByRole('button', { name: he.help.list.title }));
    const card = screen.getByRole('dialog', { name: he.help.list.title });
    const list = within(card).getByRole('list', { name: he.help.list.title });
    expect(list.tabIndex).toBe(0);
    // the card opens on it: the arrow keys and Page Down scroll it from the first moment
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(document.activeElement).toBe(list);
  });

  it('a card whose title isn’t plain text is named by its label; its intro describes it', () => {
    show(
      <AreaHelp
        label="הסבר על הכלים"
        title={<span>הכלים במפה</span>}
        intro="גוררים שולחנות"
        items={[{ label: 'שולחן', text: 'מוסיף שולחן' }]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'הסבר על הכלים' }));
    const card = screen.getByRole('dialog', { name: 'הכלים במפה' });
    expect(document.getElementById(card.getAttribute('aria-describedby')!)!.textContent).toBe(
      'גוררים שולחנות',
    );
  });

  it('an ⓘ is named by what it explains; its bubble is named like it and described by its text', () => {
    const name = fmt(he.common.explainOf, { name: he.seating.auto.scoreName });
    expect(name).toBe('הסבר: הציון');
    show(
      <>
        <InfoTip text={he.seating.auto.scoreHint} label={name} />
        <InfoTip
          text={he.seating.guests.showPendingHint}
          label={fmt(he.common.explainOf, { name: he.seating.guests.showPending })}
        />
      </>,
    );
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'הסבר: הציון',
      'הסבר: גם מי שעוד לא ענו',
    ]);
    fireEvent.click(screen.getByRole('button', { name }));
    const bubble = screen.getByRole('dialog', { name });
    expect(document.getElementById(bubble.getAttribute('aria-describedby')!)!.textContent).toBe(
      he.seating.auto.scoreHint,
    );
  });

  it('"Explanation: {name}" is there in both languages', () => {
    expect(fmt(dictFor('en').common.explainOf, { name: 'the score' })).toBe('Explanation: the score');
    expect(dictFor('en').seating.auto.scoreName).toBeTruthy();
  });
});

describe('the card’s "in the guide" and "ask the assistant" in a modal', () => {
  it('on a page: open the help panel on the guide, or the assistant', () => {
    const { heard, stop } = panelOpenings();
    show(<HelpFor area="rail" />);
    fireEvent.click(screen.getByRole('button', { name: he.help.rail.title }));
    fireEvent.click(screen.getByRole('button', { name: he.helpCenter.readGuide }));
    expect(heard).toEqual([expect.objectContaining({ tab: 'guide' })]);
    stop();
  });

  it('in a window that can’t make way (publish, versions…): not shown, with or without `inDialog`', () => {
    show(
      <Dialog open title="פרסום ההזמנה" closeLabel="סגירה" help={<HelpFor area="publish" />}>
        <p>תוכן</p>
      </Dialog>,
    );
    fireEvent.click(screen.getByRole('button', { name: he.help.publish.title }));
    const card = screen.getByRole('dialog', { name: he.help.publish.title });
    expect(within(card).queryByRole('button', { name: he.helpCenter.readGuide })).toBeNull();
    expect(within(card).queryByRole('button', { name: he.support.ask })).toBeNull();
  });

  it('in a modal that makes way: the modal closes first, then the panel opens', () => {
    const order: string[] = [];
    const { heard, stop } = panelOpenings(order);
    show(
      <ModalScope handOff={() => order.push('modal closed')}>
        <HelpFor area="rail" />
      </ModalScope>,
    );
    fireEvent.click(screen.getByRole('button', { name: he.help.rail.title }));
    fireEvent.click(screen.getByRole('button', { name: he.support.ask }));
    expect(order).toEqual(['modal closed', 'panel']);
    expect(heard).toHaveLength(1);
    stop();
  });

  it('the editor’s sheet on a phone: "in the guide" closes the sheet, and the page answers taps again', () => {
    const { heard, stop } = panelOpenings();
    function Editor() {
      const [open, setOpen] = useState(true);
      return <SectionsSheet open={open} onOpenChange={setOpen} onNavigate={() => setOpen(false)} />;
    }
    show(<Editor />);
    expect(screen.getByRole('dialog', { name: he.editor.sectionsSheet })).toBeTruthy();
    // the sheet is modal: the page behind it takes no taps — the help panel would be frozen there
    expect(document.body.style.pointerEvents).toBe('none');

    fireEvent.click(screen.getByRole('button', { name: he.help.rail.title }));
    const card = screen.getByRole('dialog', { name: he.help.rail.title });
    fireEvent.click(within(card).getByRole('button', { name: he.helpCenter.readGuide }));

    expect(heard).toEqual([expect.objectContaining({ tab: 'guide' })]);
    expect(screen.queryByRole('dialog', { name: he.editor.sectionsSheet })).toBeNull();
    expect(document.body.style.pointerEvents).not.toBe('none');
    stop();
  });
});

describe('Esc on the seating screen', () => {
  function Screen({ back }: { back: () => void }) {
    const root = useRef<HTMLDivElement>(null);
    useEscapeBack(root, back);
    return (
      <div ref={root}>
        <AreaHelp
          label="הסבר על הכלים"
          title="מה כל כפתור עושה"
          items={[{ label: 'שולחן', text: 'מוסיף' }]}
        />
        <InfoTip label="הסבר: גם מי שעוד לא ענו" text="מוזמנים שעוד לא אישרו" />
        <input aria-label="חיפוש" />
        {/* the map's table: drops itself on Esc, and says so */}
        <button
          type="button"
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.preventDefault();
          }}
        >
          שולחן 1
        </button>
      </div>
    );
  }
  const esc = (el: Element = document.activeElement ?? document.body) =>
    fireEvent.keyDown(el, { key: 'Escape' });

  it('closes the open "?" card or ⓘ bubble and nothing else; the next Esc steps the screen back', () => {
    const back = vi.fn();
    show(
      <>
        <Screen back={back} />
        <button type="button">מחוץ למסך</button>
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'הסבר על הכלים' }));
    expect(screen.getByRole('dialog', { name: 'מה כל כפתור עושה' })).toBeTruthy();
    esc();
    expect(screen.queryByRole('dialog', { name: 'מה כל כפתור עושה' })).toBeNull();
    expect(back).not.toHaveBeenCalled();

    // the bubble takes its Esc wherever the focus is (here: none, the key comes from <body>)
    fireEvent.click(screen.getByRole('button', { name: 'הסבר: גם מי שעוד לא ענו' }));
    expect(screen.getByRole('dialog', { name: 'הסבר: גם מי שעוד לא ענו' })).toBeTruthy();
    esc(document.body);
    expect(screen.queryByRole('dialog', { name: 'הסבר: גם מי שעוד לא ענו' })).toBeNull();
    expect(back).not.toHaveBeenCalled();

    // nothing open: one step back per press
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    esc(document.body);
    expect(back).toHaveBeenCalledTimes(1);
    esc(document.body);
    expect(back).toHaveBeenCalledTimes(2);
  });

  it('leaves alone an Esc the map’s table took, one typed in a field, and one pressed elsewhere on the page', () => {
    const back = vi.fn();
    show(
      <>
        <Screen back={back} />
        <button type="button">מחוץ למסך</button>
      </>,
    );
    esc(screen.getByRole('button', { name: 'שולחן 1' }));
    esc(screen.getByRole('textbox', { name: 'חיפוש' }));
    esc(screen.getByRole('button', { name: 'מחוץ למסך' }));
    expect(back).not.toHaveBeenCalled();
  });
});

describe('the design gallery’s and the preview’s "?"', () => {
  it('names the buttons the preview ends with: "quick with AI" and "manual", or one "use this design"', () => {
    expect(createHelpHide([true])).toEqual(['use']);
    expect(createHelpHide([false])).toEqual(['ai', 'manual']);
    // a gallery of both kinds explains all three
    expect(createHelpHide([true, false])).toEqual([]);
  });

  it('calls each button by the words on it, in Hebrew and in English', () => {
    for (const locale of ['he', 'en'] as const) {
      const t = dictFor(locale);
      for (const area of ['gallery', 'preview'] as const) {
        expect(t.help[area].items.ai.label).toBe(t.gallery.preview.useAi);
        expect(t.help[area].items.manual.label).toBe(t.gallery.preview.useManual);
        expect(t.help[area].items.use.label).toBe(t.gallery.preview.use);
      }
    }
  });

  it('a preview with the AI: its card has "manual" and "quick with AI", not "use this design"', () => {
    show(<HelpFor area="preview" inDialog hide={createHelpHide([true])} />);
    fireEvent.click(screen.getByRole('button', { name: he.help.preview.title }));
    const card = screen.getByRole('dialog', { name: he.help.preview.title });
    expect(within(card).getByText(he.gallery.preview.useManual)).toBeTruthy();
    expect(within(card).getByText(he.gallery.preview.useAi)).toBeTruthy();
    expect(within(card).queryByText(he.gallery.preview.use)).toBeNull();
  });

  it('the gallery today: every design offers the AI, so its card leaves "use this design" out', () => {
    const ids = [...TEMPLATES.values()].filter((e) => e.manifest.listed).map((e) => e.manifest.id);
    for (const ui of ['he', 'en'] as const) {
      const ai = ids.map((id) => offersAi(id, ui));
      expect(createHelpHide(ai)).toEqual(
        ai.every(Boolean) ? ['use'] : ai.some(Boolean) ? [] : ['ai', 'manual'],
      );
    }
    expect(ids.every((id) => offersAi(id, 'he'))).toBe(true);
  });
});
