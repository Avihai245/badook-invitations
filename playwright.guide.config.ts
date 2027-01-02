import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// The guide's screenshots (tests/guide-shots), not a test: `npm run guide-shots` after `npm run build`.
// The same local stack as the end-to-end tests, and a second server without the official WhatsApp
// sending, for the screens of a host who sends from their own number.
type Server = { command: string; url?: string; env?: Record<string, string>; reuseExistingServer?: boolean };
const servers = [base.webServer ?? []].flat() as Server[];
const app = servers.at(-1)!;
const port = Number(process.env.PW_PORT || 3100);
const ownPort = port + 1;

export default defineConfig({
  ...base,
  testDir: './tests/guide-shots',
  outputDir: './tests/.artifacts/guide-shots/results',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  projects: [{ name: 'guide-shots' }],
  use: { ...base.use, trace: 'off' },
  webServer: [
    ...servers.map((s) => ({ ...s, reuseExistingServer: true })),
    {
      ...app,
      command: `npx next start -p ${ownPort}`,
      url: `http://127.0.0.1:${ownPort}/`,
      reuseExistingServer: true,
      env: {
        ...app.env,
        INVITES_PUBLIC_BASE_URL: `http://127.0.0.1:${ownPort}`,
        INVITES_WHATSAPP_TOKEN: '',
        INVITES_WHATSAPP_PHONE_NUMBER_ID: '',
      },
    },
  ] as typeof base.webServer,
});
