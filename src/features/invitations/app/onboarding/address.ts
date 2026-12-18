/**
 * The start wizard's address (/app/invitations/new). Its screen is kept in it (`?step=2`, `?step=3`;
 * none: the first), one step of the browser's history each, so the browser's or the phone's Back goes
 * to the screen before instead of leaving the wizard. No client code here: the page and its loading
 * screen read it on the server too.
 */

export type Step = 1 | 2 | 3;

/** The screen an address asks for (anything else: the first). */
export function stepFrom(value: string | null | undefined): Step {
  return value === '2' ? 2 : value === '3' ? 3 : 1;
}

/** This address on another screen of the wizard (its other parameters kept). */
export function stepHref(href: string, step: Step): string {
  const url = new URL(href);
  if (step > 1) url.searchParams.set('step', String(step));
  else url.searchParams.delete('step');
  return url.pathname + url.search + url.hash;
}

/**
 * "New event" opens on the start wizard; the design gallery is shown instead for a link to a design
 * (`?template=`), to a kind of event (`?type=`), "skip" (`?gallery=1`) and the dev previews.
 */
export function opensStartWizard(params: Record<string, string | string[] | undefined>): boolean {
  return !params.template && !params.type && !params.gallery && !params.previews;
}
