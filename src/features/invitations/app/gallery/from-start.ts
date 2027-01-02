import type { AppDict } from '@/lib/i18n/app.he';
import type { Locale, TemplateManifest } from '../../contracts/types';
import { todayIn } from '../../contracts/validate';
import { isFreeLocale } from '../../lib/locales';
import { browserTimezone, DEFAULT_TIMEZONE } from '../../lib/timezones';
import { COUPLE_EVENTS } from '../../templates/seed-copy';
import { USUAL_TIME, type StartAnswers } from '../onboarding/answers';
import type { NewInvitation } from './create';
import { nameFields, type WizardSeed } from './CreateWizard';

/** The language names are typed in: the screen's, when the design has it. */
export function typedLocale(
  manifest: Pick<TemplateManifest, 'supportsLocales'>,
  ui: Locale,
  moreLanguages: boolean,
): Locale {
  const supported = manifest.supportsLocales.filter((l) => moreLanguages || isFreeLocale(l));
  return supported.includes(ui) ? ui : supported[0]!;
}

/**
 * The invitation a design makes from what the start wizard was told — everything it asks was answered
 * there, so "use this design" opens the editor at once instead of asking again. Null (the create wizard
 * asks): no answers in this tab, a name or the date missing or past, a design not made for that kind of
 * event, or the gallery filtered since by another kind.
 */
export function fromStart(
  answers: StartAnswers | null,
  seed: WizardSeed,
  manifest: Pick<TemplateManifest, 'categories' | 'supportsLocales'>,
  {
    ui,
    moreLanguages,
    fields: labels,
    now = Date.now(),
  }: { ui: Locale; moreLanguages: boolean; fields: AppDict['wizard']['fields']; now?: number },
): NewInvitation | null {
  if (!answers?.date || !manifest.categories.includes(answers.eventType)) return null;
  const { eventType, date, names } = answers;
  if (seed.eventType && seed.eventType !== eventType) return null;
  const timezone = ui === 'he' ? DEFAULT_TIMEZONE : browserTimezone();
  if (date < todayIn(timezone, now)) return null;
  const fields = nameFields(eventType, labels);
  if (fields.some((f) => f.required && !names[f.key]?.trim())) return null;
  const locale = typedLocale(manifest, ui, moreLanguages);
  const l10n = (v: string | undefined) => (v?.trim() ? { [locale]: v.trim() } : null);
  return {
    templateId: seed.templateId,
    eventType,
    locales: [locale],
    defaultLocale: locale,
    hosts: {
      primary: l10n(names.primary) ?? {},
      secondary: COUPLE_EVENTS.includes(eventType) ? l10n(names.secondary) : null,
      parents: fields.some((f) => f.key === 'parents') ? l10n(names.parents) : null,
    },
    age: null,
    paletteId: seed.paletteId,
    fontPairId: seed.fontPairId,
    date,
    startTime: answers.time || USUAL_TIME,
    timezone,
  };
}
