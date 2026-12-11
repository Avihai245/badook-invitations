import type { Page } from '@playwright/test';

/** Each screen of an event's space and the stage that holds it on a phone's bar (workspace/stages.ts). */
const STAGE_OF: Record<string, string> = {
  tasks: 'plan',
  budget: 'plan',
  vendors: 'plan',
  ideas: 'plan',
  design: 'invite',
  guests: 'invite',
  share: 'invite',
  responses: 'invite',
  seating: 'arrange',
  live: 'celebrate',
  gallery: 'celebrate',
  film: 'celebrate',
};

/**
 * A screen of the event's navigation, in the DOM whatever the screen size (the sidebar is in the page
 * on a phone too, just not shown): for "is it offered" checks.
 */
export const navItem = (page: Page, key: string) =>
  page.getByTestId('event-sidebar').locator(`[data-nav="${key}"]`);

/**
 * Goes to a screen of the event the way a host does: the sidebar on a computer (opening its stage first
 * when it's folded), the stage's button on a phone (its sheet, or the screen itself when it has one).
 */
export async function navTo(page: Page, key: string) {
  const side = page.getByTestId('event-sidebar');
  const stage = STAGE_OF[key];
  if (await side.isVisible()) {
    const toggle = side.locator(`[data-stage-toggle="${stage}"]`);
    if (stage && (await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await side.locator(`[data-nav="${key}"]`).click();
    return;
  }
  if (stage) {
    const button = page.getByTestId('event-bottom-bar').locator(`[data-stage-button="${stage}"]`);
    // a stage with one screen is a link straight to it; the others open a sheet with their screens
    const direct = (await button.evaluate((el) => el.tagName)) === 'A';
    await button.click();
    if (!direct) await page.getByRole('dialog').locator(`[data-nav="${key}"]`).click();
  } else
    await page.goto(page.url().replace(/(\/app\/invitations\/[^/]+).*$/, `$1/${key === 'home' ? '' : key}`));
}
