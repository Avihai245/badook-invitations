'use client';

import { Crown, ExternalLink, Pencil, Sparkles } from 'lucide-react';
import { useMemo, useRef, useState, type RefObject } from 'react';
import { Button, Dialog, PhoneFrame, Segmented, cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { Locale, Palette } from '../../contracts/types';
import { LibraryFontPairs } from '../../editor/fields/font-library';
import { isFreeLocale } from '../../lib/locales';
import { usePreviewChannel } from '../../editor/preview/usePreviewChannel';
import { demoDocument } from '../../templates/demo';
import { requireTemplate } from '../../templates/registry';
import { HelpFor } from '../HelpFor';

export interface DesignChoice {
  paletteId: string | null;
  fontPairId: string | null;
}

/** How the invitation is made from here: a short AI questionnaire, or the 3-step wizard. */
export type CreateMode = 'ai' | 'manual';

/** The buttons a preview ends with, as the "?" names them (help.*.ts, `gallery` and `preview`). */
export type CreateButton = 'ai' | 'manual' | 'use';
const CREATE_BUTTONS: readonly CreateButton[] = ['ai', 'manual', 'use'];

/**
 * What a "?" about the previews leaves out, given whether each design it is about offers the AI
 * questionnaire (PreviewDialog's `ai`): such a preview ends with "quick create with AI" and "fill in
 * manually", any other with one "use this design" — the "?" names only buttons a preview shows.
 */
export function createHelpHide(ai: readonly boolean[]): CreateButton[] {
  const shown = new Set(ai.flatMap((x): CreateButton[] => (x ? ['ai', 'manual'] : ['use'])));
  return CREATE_BUTTONS.filter((button) => !shown.has(button));
}

/**
 * Gallery preview (§9B.3-B): the template's demo invitation live in a phone, with its palette presets
 * and font pairs (its own, then the font library's) switching the preview instantly; then "Quick
 * create with AI" (a few questions: AssistantWizard) or "Fill in manually" (the wizard — or, with the start wizard's details in, the editor at once: `ready`). `ai`: the
 * questionnaire is offered (the design has Hebrew or English). Those choices stay at the bottom of the
 * screen while the colors and the font library scroll by (on a phone the window is some 1,800px tall).
 */
export function PreviewDialog({
  templateId,
  locale,
  onLocaleChange,
  onClose,
  onUse,
  ai = false,
  aiLocked = false,
  premiumLocked = false,
  ready = false,
  creating = false,
  error = null,
  returnFocus,
}: {
  templateId: string;
  locale: Locale;
  onLocaleChange: (l: Locale) => void;
  onClose: () => void;
  onUse: (choice: DesignChoice, mode: CreateMode) => void;
  ai?: boolean;
  /** the host's plan doesn't include the questionnaire: filling in by hand is the main button, and the AI's
   *  (its crown says it is an upgrade) opens the pitch beside it */
  aiLocked?: boolean;
  /** the plan doesn't publish premium designs: a premium one says so here, before it is filled in */
  premiumLocked?: boolean;
  /** the start wizard's details are in: "use this design" makes the invitation at once, and says so */
  ready?: boolean;
  /** the invitation is being made: the button shows it, and the dialog stays */
  creating?: boolean;
  /** it couldn't be made */
  error?: string | null;
  /** the card it was opened from (Dialog's `returnFocus`) */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { t, fmt, locale: ui } = useUi();
  const { manifest } = requireTemplate(templateId);
  const [paletteId, setPaletteId] = useState<string | null>(null);
  const [fontPairId, setFontPairId] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  // the gallery previews in Hebrew or English (its posters' language); the other languages come
  // with the invitation's own settings
  const locales = useMemo(() => manifest.supportsLocales.filter(isFreeLocale), [manifest]);

  const doc = useMemo(() => {
    const d = demoDocument(templateId, undefined, locales, locale);
    const preset = manifest.palettePresets.find((p) => p.id === paletteId);
    const editable = new Set<string>(manifest.tokens.editablePaletteKeys);
    if (preset)
      d.theme.palette = Object.fromEntries(
        Object.entries(preset.palette).filter(([k]) => editable.has(k)),
      ) as Partial<Palette>;
    if (fontPairId) d.theme.fontPairId = fontPairId;
    return d;
  }, [templateId, manifest, locales, locale, paletteId, fontPairId]);
  usePreviewChannel(frame, { doc, locale });

  const name = manifest.name[ui] ?? manifest.name.en ?? manifest.id;
  const sample = { he: 'נועה & איתי', en: 'Noa & Itay' };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !creating && onClose()}
      returnFocus={returnFocus}
      title={fmt(t.gallery.preview.title, { name })}
      description={manifest.description[ui] ?? manifest.description.en}
      closeLabel={creating ? undefined : t.common.close}
      help={<HelpFor area="preview" inDialog hide={createHelpHide([ai])} />}
      className="max-w-[920px]!"
    >
      <div className="flex flex-col items-center gap-6 md:flex-row md:items-start">
        <div className="shrink-0">
          <PhoneFrame
            src={`/app/preview-frame/${templateId}`}
            title={fmt(t.gallery.preview.phoneLabel, { name })}
            iframeRef={frame}
            scale={0.6}
          />
        </div>
        <div className="flex w-full min-w-0 flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented<Locale>
              label={t.gallery.previewLanguage}
              value={locale}
              onValueChange={onLocaleChange}
              options={locales.map((l) => ({
                value: l,
                label: l === 'he' ? t.common.hebrew : t.common.english,
              }))}
            />
            {/* here rather than with the choices below, which then fit in one row on a phone */}
            <Button variant="ghost" asChild icon={<ExternalLink className="icon-dir" />}>
              <a href={`/i/demo-${templateId}?lang=${locale}&open=1`} target="_blank" rel="noreferrer">
                {t.gallery.preview.liveDemo}
              </a>
            </Button>
          </div>
          {manifest.palettePresets.length ? (
            <fieldset>
              <legend className="mb-2 text-[13px] font-semibold">{t.gallery.preview.palettes}</legend>
              <div className="grid grid-cols-2 gap-2">
                {manifest.palettePresets.map((p) => {
                  const palette = { ...manifest.tokens.palette, ...p.palette };
                  const on = (paletteId ?? manifest.palettePresets[0]?.id) === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setPaletteId(p.id)}
                      className={cn(
                        'flex items-center gap-2 rounded-card border bg-surface px-3 py-2.5 text-start text-[13px]',
                        on ? 'border-ink ring-1 ring-ink' : 'border-line hover:bg-subtle',
                      )}
                    >
                      <span aria-hidden className="flex gap-1">
                        {[palette.bg, palette.accent, palette.ink].map((c, i) => (
                          <span
                            key={i}
                            className="size-3.5 rounded-full border border-black/10"
                            style={{ background: c }}
                          />
                        ))}
                      </span>
                      <span className="truncate">{p.name[ui] ?? p.name.en}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          <fieldset>
            <legend className="mb-2 text-[13px] font-semibold">{t.gallery.preview.fonts}</legend>
            <div className="grid grid-cols-1 gap-2">
              {manifest.fontPairs.map((pair) => {
                const on = (fontPairId ?? manifest.fontPairs[0]?.id) === pair.id;
                return (
                  <button
                    key={pair.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setFontPairId(pair.id)}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-card border bg-surface px-3 py-2.5 text-start',
                      on ? 'border-ink ring-1 ring-ink' : 'border-line hover:bg-subtle',
                    )}
                  >
                    <span className="flex min-w-0 flex-col">
                      <span
                        lang="he"
                        dir="rtl"
                        className="truncate text-[22px] leading-tight"
                        style={{ fontFamily: `"${pair.display.hebrew}", serif` }}
                      >
                        {sample.he}
                      </span>
                      <span
                        lang="en"
                        dir="ltr"
                        className="truncate text-[22px] leading-tight"
                        style={{ fontFamily: `"${pair.display.latin}", serif` }}
                      >
                        {sample.en}
                      </span>
                    </span>
                    <span className="shrink-0 text-end text-[11px] leading-snug text-muted" dir="ltr">
                      {pair.display.hebrew}
                      <br />
                      {pair.display.latin}
                    </span>
                  </button>
                );
              })}
            </div>
            <LibraryFontPairs
              mode="pressed"
              selected={fontPairId}
              onSelect={setFontPairId}
              title={t.gallery.preview.moreFonts}
            />
          </fieldset>
        </div>
      </div>
      {/* the way on, in sight from the start: it sticks to the bottom of the screen until the window's
          own end scrolls up to it (the dialog's footer would sit below the whole font library) — flush
          with the screen's edge, past the overlay's padding (p-4 sm:p-6), so nothing scrolls by under it */}
      <div
        data-preview-choices=""
        className="sticky -bottom-4 z-10 -mx-5 mt-6 -mb-5 flex flex-wrap items-center justify-end gap-2 rounded-b-dialog border-t border-line bg-surface px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 sm:pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        {premiumLocked && manifest.tier === 'premium' ? (
          <p data-preview-premium="" className="flex w-full items-center gap-1.5 text-[13px] text-muted">
            <Crown aria-hidden className="size-4 shrink-0 text-brand" />
            {t.gallery.premiumNote}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="w-full text-[13.5px] text-danger">
            {error}
          </p>
        ) : ready ? (
          <p data-preview-ready="" className="w-full text-[13px] text-pretty text-muted">
            {t.gallery.preview.ready}
          </p>
        ) : null}
        {ai ? (
          // the main button is last, and is always one this host can use
          (aiLocked ? (['ai', 'manual'] as const) : (['manual', 'ai'] as const)).map((how, i) => (
            <Button
              key={how}
              variant={i === 0 ? 'secondary' : 'primary'}
              icon={how === 'manual' ? <Pencil /> : aiLocked ? <Crown /> : <Sparkles />}
              title={how === 'ai' ? t.gallery.preview.useAiHint : undefined}
              loading={creating && how === 'manual'}
              disabled={creating}
              onClick={() => onUse({ paletteId, fontPairId }, how)}
            >
              {how === 'ai' ? t.gallery.preview.useAi : t.gallery.preview.useManual}
            </Button>
          ))
        ) : (
          <Button
            className="max-sm:w-full"
            loading={creating}
            onClick={() => onUse({ paletteId, fontPairId }, 'manual')}
          >
            {t.gallery.preview.use}
          </Button>
        )}
      </div>
    </Dialog>
  );
}
