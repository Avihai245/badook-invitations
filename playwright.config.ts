import { defineConfig, devices } from '@playwright/test';

// Playwright runs locally or in CI — never in the Amplify build (MASTER_PROMPT §1.1 rule 7).
// Base URL: PW_BASE_URL (e.g. a deployed Amplify branch) or a local stack started here:
//   a fresh Postgres database `badook_e2e` (Supabase shim + migrations + seed) behind
//   tests/support/rest-shim.mjs, and `next start` pointed at it (requires `npm run build` first and a
//   local Postgres reachable at TEST_DATABASE_URL — see tests/db).
const port = Number(process.env.PW_PORT || 3100);
const shimPort = Number(process.env.PW_SHIM_PORT || 54329);
const whatsappPort = Number(process.env.PW_WHATSAPP_PORT || 54340);
// the text-to-speech stand-in (tests/support/mock-tts.mjs, features/voice)
const ttsPort = Number(process.env.PW_TTS_PORT || 55041);
// Stripe's stand-in (tests/support/mock-stripe.mjs), for PW_STRIPE=1
const stripePort = Number(process.env.PW_STRIPE_PORT || 55060);
const baseURL = process.env.PW_BASE_URL || `http://127.0.0.1:${port}`;
const admin = new URL(
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@127.0.0.1:5432/postgres',
);
// PW_DB_NAME: another database name, to run two local stacks side by side (with other PW_*PORTs)
const dbName = process.env.PW_DB_NAME || 'badook_e2e';
const e2eDatabase = Object.assign(new URL(admin), { pathname: `/${dbName}` }).toString();

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    trace: 'retain-on-failure',
    // a machine whose Chromium isn't the build this Playwright version downloads (a preinstalled one)
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : {}),
    // an Israeli phone: the invitations' language detection (live/detect.ts) keeps a Hebrew-first
    // invitation in Hebrew — a test that wants another language asks for it (test.use({ locale }))
    locale: 'he-IL',
  },
  projects: [
    {
      name: 'mobile',
      use: {
        ...devices['iPhone 13'],
        // Same viewport as the design reference screenshots (390×844 @2x), rendered in Chromium.
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
      },
    },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
  ],
  webServer: process.env.PW_BASE_URL
    ? undefined
    : [
        {
          command: `npx tsx tests/support/reset-local-db.ts ${dbName} --any-hour && node tests/support/rest-shim.mjs`,
          port: shimPort,
          reuseExistingServer: false,
          env: { DATABASE_URL: e2eDatabase, REST_SHIM_PORT: String(shimPort) },
          timeout: 120_000,
        },
        {
          // the WhatsApp Cloud API and Anthropic API stand-ins (tests/e2e/guests.spec.ts, support.spec.ts)
          command: 'node tests/support/mock-whatsapp.mjs',
          url: `http://127.0.0.1:${whatsappPort}/health`,
          reuseExistingServer: false,
          env: {
            MOCK_WHATSAPP_PORT: String(whatsappPort),
            MOCK_WHATSAPP_TOKEN: 'e2e-whatsapp-token',
            MOCK_AI_KEY: 'e2e-anthropic-key',
            MOCK_OPENAI_KEY: 'e2e-openai-key',
            // the WhatsApp template's languages Meta "approved" here (tests/e2e/i18n.spec.ts: Arabic isn't)
            MOCK_WHATSAPP_LANGS: 'he,en,ru',
          },
          timeout: 30_000,
        },
        {
          // Azure AI Speech's text to speech stand-in (tests/e2e/studio-voice.spec.ts)
          command: 'node tests/support/mock-tts.mjs',
          url: `http://127.0.0.1:${ttsPort}/health`,
          reuseExistingServer: false,
          env: { MOCK_TTS_PORT: String(ttsPort), MOCK_TTS_KEY: 'e2e-tts-key' },
          timeout: 30_000,
        },
        ...(process.env.PW_STRIPE
          ? [
              {
                command: 'node tests/support/mock-stripe.mjs',
                url: `http://127.0.0.1:${stripePort}/test/state`,
                reuseExistingServer: false,
                env: {
                  MOCK_STRIPE_PORT: String(stripePort),
                  MOCK_STRIPE_WEBHOOK: `${baseURL}/api/billing/stripe/webhook`,
                },
                timeout: 30_000,
              },
            ]
          : []),
        {
          command: `node tests/support/clear-isr-cache.mjs && npx next start -p ${port}`,
          url: `${baseURL}/`,
          reuseExistingServer: !process.env.CI,
          env: {
            INVITES_DEV_ROUTES: 'true',
            INVITES_PUBLIC_BASE_URL: baseURL,
            INVITES_IP_HASH_SALT: 'e2e-salt-0123456789abcdef0123456789',
            INVITES_DEMO_RSVP: 'store', // p1-public.spec.ts reads RSVPs to the seeded sample invitations
            // the daily RSVP summary endpoint (tests/e2e/p4-dashboard.spec.ts)
            INVITES_CRON_SECRET: 'e2e-cron-secret-0123456789abcdef',
            // the tests drive the WhatsApp queue and the daily run themselves (features/jobs)
            INVITES_JOBS_FALLBACK: 'off',
            NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${shimPort}`,
            NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'local-publishable',
            SUPABASE_SECRET_KEY: 'local-secret',
            // WhatsApp: the stand-in above; these two accounts send without buying credits
            INVITES_WHATSAPP_TOKEN: 'e2e-whatsapp-token',
            // the end-to-end checks name their own templates (the variables, not the code's names)
            INVITES_WHATSAPP_TEMPLATES_FROM_ENV: 'on',
            INVITES_WHATSAPP_PHONE_NUMBER_ID: '100000000000001',
            INVITES_WHATSAPP_API_BASE: `http://127.0.0.1:${whatsappPort}`,
            INVITES_WHATSAPP_APP_SECRET: 'e2e-whatsapp-app-secret',
            INVITES_WHATSAPP_VERIFY_TOKEN: 'e2e-whatsapp-verify',
            // the table numbers' template (the event day: tests/e2e/event-day.spec.ts)
            INVITES_WHATSAPP_TABLE_TEMPLATE: 'badook_table',
            // the scheduled messages' templates (tests/e2e/whatsapp-messages.spec.ts)
            INVITES_WHATSAPP_REMINDER_TEMPLATE: 'badook_rsvp_reminder',
            INVITES_WHATSAPP_EVENT_TEMPLATE: 'badook_event_reminder',
            INVITES_WHATSAPP_THANKS_TEMPLATE: 'badook_thanks',
            INVITES_ADMIN_EMAILS:
              'wa-admin-mobile@example.com,wa-admin-desktop@example.com,' +
              'wa-sched-mobile@example.com,wa-sched-desktop@example.com,' +
              'i18n-admin-mobile@example.com,i18n-admin-desktop@example.com,i18n-translate-desktop@example.com,' +
              // the admin console's owners (tests/e2e/admin.spec.ts)
              'admin-owner-mobile@example.com,admin-owner-desktop@example.com',
            // the languages the templates are set up in — Arabic among them, which the stand-in refuses
            INVITES_WHATSAPP_TEMPLATE_LANGS: 'he,en,ru,ar',
            // the gallery link's template (tests/e2e/gallery-section.spec.ts)
            INVITES_WHATSAPP_GALLERY_TEMPLATE: 'badook_gallery',
            // face search offered (it still waits for each host to turn it on: tests/e2e/faces.spec.ts)
            INVITES_FACE_ALBUMS: 'on',
            // event planning offered (tests/e2e/planning.spec.ts)
            INVITES_PLANNING: 'on',
            // billing through our own test payment page instead of PayPlus (tests/e2e/billing.spec.ts)
            INVITES_BILLING_TEST_MODE: 'true',
            // the support assistant: the Anthropic API stand-in above (tests/e2e/support.spec.ts)
            ANTHROPIC_API_KEY: 'e2e-anthropic-key',
            INVITES_AI_MODEL: 'e2e-model',
            // the partner API (tests/e2e/partner.spec.ts)
            INVITES_PARTNER_API_KEY: 'e2e-partner-key-0123456789abcdef0123',
            INVITES_AI_API_BASE: `http://127.0.0.1:${whatsappPort}`,
            // the AI photos: OpenAI's image model, the stand-in above (tests/e2e/album-ai-photos.spec.ts) —
            // a key of its own, so the support chat stays on the Anthropic stand-in
            INVITES_AI_IMAGE_API_KEY: 'e2e-openai-key',
            INVITES_AI_API_BASE_OPENAI: `http://127.0.0.1:${whatsappPort}`,
            // the album's thank-you template (tests/e2e/album-ai-photos.spec.ts)
            INVITES_WHATSAPP_ALBUM_TEMPLATE: 'badook_album',
            // the host's alert when a scheduled send fails (tests/e2e/scheduler.spec.ts)
            INVITES_WHATSAPP_HOST_ALERT_TEMPLATE: 'badook_host_alert',
            // the invitation read aloud: the text-to-speech stand-in above (features/voice)
            INVITES_TTS_AZURE_KEY: 'e2e-tts-key',
            INVITES_TTS_AZURE_REGION: 'e2e',
            INVITES_TTS_AZURE_ENDPOINT: `http://127.0.0.1:${ttsPort}`,
            // PW_LEGAL_V2=1: version 2 of the legal documents in force, with a made-up operator
            // (tests/e2e/legal-v2.spec.ts, docs/legal/README.md); every other run keeps it off
            ...(process.env.PW_LEGAL_V2
              ? {
                  INVITES_LEGAL_V2: 'true',
                  INVITES_LEGAL_V2_EFFECTIVE: '2026-01-01',
                  INVITES_LEGAL_NAME: 'Test Operator Ltd',
                  INVITES_LEGAL_ID: '510000000',
                  INVITES_LEGAL_ADDRESS: '1 Test Street, Tel Aviv',
                  INVITES_SUPPORT_EMAIL: 'support@example.test',
                }
              : {}),
            // PW_STRIPE=1: payments through Stripe, the stand-in above (tests/e2e/stripe.spec.ts)
            ...(process.env.PW_STRIPE
              ? {
                  INVITES_BILLING_TEST_MODE: 'false',
                  INVITES_STRIPE: 'all',
                  INVITES_STRIPE_SECRET_KEY: 'rk_test_mock',
                  INVITES_STRIPE_WEBHOOK_SECRET: 'whsec_mock',
                  INVITES_STRIPE_API_BASE: `http://127.0.0.1:${stripePort}`,
                }
              : {}),
            // PW_EVENT_PASS=1 (with PW_STRIPE=1): the package for one event is sold (tests/e2e/event-pass.spec.ts)
            ...(process.env.PW_EVENT_PASS ? { INVITES_EVENT_PASS: 'all' } : {}),
            // PW_MARKETING=1: marketing measurement on, with a made-up container the test answers itself
            // (tests/e2e/marketing.spec.ts); every other run keeps it off
            ...(process.env.PW_MARKETING
              ? {
                  INVITES_GTM_ID: 'GTM-TEST000',
                  INVITES_GA_ID: 'G-TEST000000',
                  INVITES_MARKETING_EFFECTIVE: '2026-12-31',
                }
              : {}),
            // PW_RECORDING=1: session recordings on, with a made-up project (tests/e2e/recording.spec.ts)
            ...(process.env.PW_RECORDING
              ? { INVITES_CLARITY_ID: 'testproject', INVITES_CLARITY_EFFECTIVE: '2026-12-31' }
              : {}),
          },
          timeout: 120_000,
        },
      ],
});
