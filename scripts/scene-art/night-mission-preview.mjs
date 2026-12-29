// The "night-mission" design's gallery poster (manifest.previewImage): the first screen — the car on the
// boulevard — rendered by the app itself (the design's demo), without the texts and the controls.
//
//   node scripts/scene-art/night-mission-preview.mjs <base url of a running app with the dev routes>
//     (INVITES_DEV_ROUTES=true) → public/templates/night-mission/preview.webp, and its entry in the
//     placeholder list (night-mission.mjs rewrites the design's entries: run this one after it)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import sharp from 'sharp';

const base = process.argv[2];
if (!base) {
  console.error('usage: node scripts/scene-art/night-mission-preview.mjs <base url>');
  process.exit(1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const out = join(root, 'public/templates/night-mission/preview.webp');

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 540, height: 960 },
  deviceScaleFactor: 2,
  locale: 'he-IL',
});
await page.goto(`${base}/dev/invitations/render/night-mission/he/demo?open=1`, { waitUntil: 'load' });
await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
await page.addStyleTag({
  content:
    '.sc-track main,.sc-cta,.fab,.lang-menu,.fab-listen-slot,nextjs-portal{visibility:hidden!important}',
});
await page.waitForTimeout(1500);
const shot = await page.screenshot({ type: 'png' });
await browser.close();
const webp = await sharp(shot).resize({ width: 1080 }).webp({ quality: 80, effort: 6 }).toBuffer();
writeFileSync(out, webp);
const listFile = join(root, 'src/features/invitations/templates/placeholder-media.json');
const list = JSON.parse(readFileSync(listFile, 'utf8'));
list.templates['night-mission']['preview.webp'] = {
  hash: createHash('md5').update(webp).digest('hex').slice(0, 10),
  bytes: webp.length,
};
writeFileSync(listFile, `${JSON.stringify(list, null, 2)}\n`);
console.log(out);
