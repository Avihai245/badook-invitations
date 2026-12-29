import 'server-only';
import { z } from 'zod';
import { WHATSAPP_TEMPLATES } from './whatsapp-templates';

const flag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v.trim() === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()),
    );

/**
 * Server-side configuration (every name matches amplify.yml's
 * `^(NEXT_PUBLIC_|SUPABASE_|INVITES_|ANTHROPIC_API_KEY=|OPENAI_API_KEY=)`). Documented in .env.example.
 */
/** The OpenAI model used when OPENAI_API_KEY is set and INVITES_AI_MODEL_OPENAI isn't. */
export const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
/** OpenAI shut these down on 2026-12-11: a deployment still set to one gets the default instead. */
const CLOSED_OPENAI_MODEL = /^gpt-5(-mini|-nano)?(-2025-08-07)?$/i;
/** An OpenAI text model's setting: empty, or a model that is gone, is `fallback`. */
const openAiTextModel = (fallback: string) =>
  z
    .string()
    .trim()
    .default('')
    .transform((m) => (!m || CLOSED_OPENAI_MODEL.test(m) ? fallback : m));
/** The support chat's: OpenAI's cheapest text model (developers.openai.com/api/docs/pricing, 2026-12). */
export const DEFAULT_SUPPORT_CHAT_MODEL_OPENAI = 'gpt-6-luna';

const ServerEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().default(''),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().default(''),
  SUPABASE_SECRET_KEY: z.string().default(''),
  INVITES_IP_HASH_SALT: z.string().default(''),
  // replies to the site's sample invitations: checked, not kept; 'store' keeps them (end-to-end tests)
  INVITES_DEMO_RSVP: z.string().trim().toLowerCase().default(''),
  INVITES_PUBLIC_BASE_URL: z
    .url()
    .default('http://localhost:3000')
    .transform((u) => u.replace(/\/+$/, '')),
  INVITES_BRAND_NAME: z.string().trim().min(1).default('Badook'),
  INVITES_SUPPORT_EMAIL: z.union([z.email(), z.literal('')]).default(''),
  INVITES_FEATURE_ENABLED: flag(true),
  INVITES_DEV_ROUTES: flag(false),
  INVITES_TURNSTILE_SITE_KEY: z.string().default(''),
  NEXT_PUBLIC_TEMPLATE_MEDIA_BASE_URL: z.string().default(''),
  // host notifications (P4): Resend API key + sender; without them emails are only logged
  INVITES_EMAIL_API_KEY: z.string().default(''),
  INVITES_EMAIL_FROM: z.string().default(''),
  // bearer token of POST /api/cron/* (a scheduler's calls); empty = those endpoints are off
  INVITES_CRON_SECRET: z.string().default(''),
  // the app runs its recurring jobs by itself on its own traffic (features/jobs); off: only a scheduler
  INVITES_JOBS_FALLBACK: flag(true),
  // feature flags (features/flags): features this deployment doesn't offer, comma-separated ids
  INVITES_FEATURES_OFF: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean),
    ),
  // the face albums process biometric data: off until approved (docs/features.md)
  INVITES_FACE_ALBUMS: flag(false),
  // the planning section (tasks, budget, vendors, ideas): off until its migrations are applied
  INVITES_PLANNING: flag(false),
  // the agent chat (features/agent): the assistant that acts in the host's account. Off until its
  // migration (supabase/migrations/*_agent.sql) is applied; "admins": the platform's admins only;
  // "all": every signed-in host. Needs ANTHROPIC_API_KEY, or else OPENAI_API_KEY.
  INVITES_AGENT_EXEC: z.enum(['', 'off', 'admins', 'all']).default(''),
  // its model (Anthropic's id; empty: features/agent-exec/server/model.ts's default) and effort
  INVITES_AGENT_EXEC_MODEL: z.string().trim().default(''),
  INVITES_AGENT_EXEC_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
  // its model when it runs on OpenAI's key (no Anthropic key); empty: gpt-6-luna, falling back to
  // INVITES_AGENT_AI_MODEL_OPENAI, then INVITES_AI_MODEL_OPENAI, if the account can't use it
  INVITES_AGENT_EXEC_MODEL_OPENAI: openAiTextModel(''),
  // and its reasoning effort there: low, as every OpenAI call here (a step has about 24 s)
  INVITES_AGENT_EXEC_EFFORT_OPENAI: z.enum(['low', 'medium', 'high']).default('low'),
  // turns a host may run in an hour, and the site's turns a day (a cost ceiling)
  INVITES_AGENT_EXEC_HOURLY_LIMIT: z.coerce.number().int().nonnegative().default(60),
  INVITES_AGENT_EXEC_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(3000),
  // comma-separated emails with the top plan and the admin tools (the platform's owners)
  INVITES_ADMIN_EMAILS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean),
    ),

  // ── support assistant (AI chat): Anthropic API; without a key it answers from the built-in guide ──
  ANTHROPIC_API_KEY: z.string().default(''),
  // the model's id (Anthropic's models page); without it, too, the guide answers
  INVITES_AI_MODEL: z.string().trim().default(''),
  INVITES_AI_API_BASE: z
    .url()
    .default('https://api.anthropic.com')
    .transform((u) => u.replace(/\/+$/, '')),
  // questions a day for the whole site (a cost ceiling); past it the assistant answers from the guide
  INVITES_AI_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(2000),
  // OpenAI instead: with this key the support chat answers through it (chat.completions), and so does
  // the gallery's "quick create with AI" questionnaire when there is no Anthropic key — every other AI
  // feature above (gallery_ai, translate_ai, art_direction, planning_ai) stays on ANTHROPIC_API_KEY +
  // INVITES_AI_MODEL regardless. The model: INVITES_AI_MODEL_OPENAI, or DEFAULT_OPENAI_MODEL when empty.
  // The AI photos with the people of honor (ai_photos) need it: OpenAI's image model (below).
  OPENAI_API_KEY: z.string().default(''),
  INVITES_AI_MODEL_OPENAI: openAiTextModel(DEFAULT_OPENAI_MODEL),
  // the support chat's own model on that key: the cheapest GPT (questions about the product need no more)
  INVITES_SUPPORT_CHAT_MODEL_OPENAI: openAiTextModel(DEFAULT_SUPPORT_CHAT_MODEL_OPENAI),
  INVITES_AI_API_BASE_OPENAI: z
    .url()
    .default('https://api.openai.com')
    .transform((u) => u.replace(/\/+$/, '')),
  // ── AI photos with the people of honor (feature ai_photos): OpenAI's image model, OPENAI_API_KEY ──
  // the GPT Image model ("gpt-image-2", or a newer one such as a gpt-image-2.5 model, as OpenAI names it)
  INVITES_AI_IMAGE_MODEL: z.string().trim().default('gpt-image-2'),
  // a key of its own for the images (a separate budget or project); empty: OPENAI_API_KEY
  INVITES_AI_IMAGE_API_KEY: z.string().trim().default(''),
  // low | medium | high: the price and the time of each photo grow with it
  INVITES_AI_IMAGE_QUALITY: z.enum(['low', 'medium', 'high']).default('medium'),
  // how the server asks for a photo: 'images' (the Images API, one request that waits for the photo),
  // 'background' (the Responses API in background mode: started at once, checked with short requests —
  // for hosts that cut long requests, like Amplify's 30 seconds), 'auto' (background, else images)
  INVITES_AI_IMAGE_TRANSPORT: z.enum(['auto', 'images', 'background']).default('auto'),
  // the text model that runs the image tool in background mode (it only passes the request on)
  INVITES_AI_IMAGE_MAINLINE_MODEL: openAiTextModel(DEFAULT_OPENAI_MODEL),
  // photos a day for the whole site (a cost ceiling); past it guests are asked to try tomorrow
  INVITES_AI_IMAGE_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(1000),
  // design concepts made by the AI a day per account ("design it for me"); past it they are composed
  // from the photos without it. The site's ceiling for them is INVITES_AI_DAILY_LIMIT.
  INVITES_ART_DIRECTION_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(12),
  // plan drafts and idea summaries made by the AI a day per account (feature planning_ai); the site's
  // ceiling for them is INVITES_AI_DAILY_LIMIT
  INVITES_PLANNING_AI_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(10),
  // instructions in words read by the AI a day per account (the editor's "change it in words"); the
  // site's ceiling for them is INVITES_AI_DAILY_LIMIT
  INVITES_EDIT_AI_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(30),
  // the smart agent (the chat that runs an event; features/agent) uses the same key — ANTHROPIC_API_KEY,
  // and without it OPENAI_API_KEY: on wherever a key is set, unless switched off here
  INVITES_AGENT: flag(true),
  // its own model; empty: INVITES_AI_MODEL, and without that the default (features/agent/server/deps.ts)
  INVITES_AGENT_AI_MODEL: z.string().trim().default(''),
  // its model when it runs on OpenAI's key; empty: INVITES_AI_MODEL_OPENAI
  INVITES_AGENT_AI_MODEL_OPENAI: openAiTextModel(''),
  // the host's messages to it a day, per account (never a ceiling for the whole site): on a paid plan,
  // and on the free plan
  INVITES_AGENT_DAILY_LIMIT: z.coerce.number().int().nonnegative().default(60),

  // ── the invitation read aloud (feature `voice`): Azure AI Speech, text to speech (REST) ──
  // without the key and region the guest's "listen" uses the device's own voice (when it has one)
  INVITES_TTS_AZURE_KEY: z.string().default(''),
  INVITES_TTS_AZURE_REGION: z.string().trim().default(''),
  // another address for the service (a local stand-in in tests); empty: the region's
  INVITES_TTS_AZURE_ENDPOINT: z
    .union([z.url(), z.literal('')])
    .default('')
    .transform((u) => u.replace(/\/+$/, '')),

  // ── live gallery (features/live-gallery) ──
  // the key its links are derived from (random, ≥32 chars); empty: the Supabase secret key. Changing
  // it keeps the links already out working; the hosts' screens then offer new ones.
  INVITES_GALLERY_SECRET: z.string().default(''),
  // the key the admin console's "act as a customer" cookie is signed with (random, ≥32 chars); empty:
  // the Supabase secret key. Set on its own, so rotating the Supabase key doesn't end those sessions
  // and the Supabase key isn't also a signing key. Changing it ends the open "act as" sessions (≤ 1 hour).
  INVITES_ACT_AS_SECRET: z.string().default(''),
  // the model for the automatic check of guests' uploads (gallery_ai); empty: INVITES_AI_MODEL
  INVITES_GALLERY_AI_MODEL: z.string().trim().default(''),

  // ── WhatsApp Business Platform (Cloud API) — the system's official number ──
  INVITES_WHATSAPP_TOKEN: z.string().trim().default(''),
  // the invitation and the RSVP follow-up carry quick-reply buttons (coming / not coming / not sure yet)
  // and the invitation the event's picture: on together with the templates that have them
  // (badook_invitation_v2, badook_rsvp_reminder_v2 — docs/whatsapp-setup.md §19)
  INVITES_WHATSAPP_RSVP_BUTTONS: flag(false),
  // the templates' names come from the code (lib/whatsapp-templates.ts); on: from the per-message
  // variables below instead (an override for an emergency, and the end-to-end tests' own names)
  INVITES_WHATSAPP_TEMPLATES_FROM_ENV: flag(false),
  INVITES_WHATSAPP_PHONE_NUMBER_ID: z.string().trim().default(''),
  // the Messaging account that pays for the sends, when the number carries more than one (a partner's too)
  INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID: z.string().trim().regex(/^\d*$/).default(''),
  INVITES_WHATSAPP_APP_SECRET: z.string().trim().default(''),
  INVITES_WHATSAPP_VERIFY_TOKEN: z.string().trim().default(''),
  INVITES_WHATSAPP_TEMPLATE: z.string().trim().min(1).default('badook_invitation'),
  // the languages the template is approved in, as Meta's codes ("he,en,ru,ar"; default he,en): each
  // guest gets theirs, else the invitation's (features/whatsapp/languages.ts) — the invitation's
  // template, the table number's and the gallery link's alike
  INVITES_WHATSAPP_TEMPLATE_LANGS: z.string().trim().optional(),
  // the older single language (used only when INVITES_WHATSAPP_TEMPLATE_LANGS isn't set)
  INVITES_WHATSAPP_TEMPLATE_LANG: z.string().trim().optional(),
  // the table number's template (features/event-day: a guest's table and the map to it), once Meta
  // approved it (docs/whatsapp-setup.md); empty: hosts send it from their own WhatsApp instead
  INVITES_WHATSAPP_TABLE_TEMPLATE: z.string().trim().default(''),
  // the gallery link's template (features/live-gallery: each guest's link to upload photos and see the
  // album), once Meta approved it (docs/whatsapp-setup.md §9); empty: hosts send it from their own WhatsApp
  INVITES_WHATSAPP_GALLERY_TEMPLATE: z.string().trim().default(''),
  // the album's thank-you template (features/album: "thank you for celebrating with us" and a button to
  // the album), once Meta approved it (docs/whatsapp-setup.md §10); empty: hosts send it themselves
  INVITES_WHATSAPP_ALBUM_TEMPLATE: z.string().trim().default(''),
  // the scheduled messages' templates (features/whatsapp/catalog.ts, docs/whatsapp-setup.md §11–13), once
  // Meta approved them; empty: that message can't be sent from the system's number (nor scheduled)
  // the RSVP follow-up to guests who haven't answered
  INVITES_WHATSAPP_REMINDER_TEMPLATE: z.string().trim().default(''),
  // a guest invited with more than one person: the invitation and the RSVP follow-up without the answer
  // buttons (the count is theirs to give on their link). Empty: everyone gets the templates above; and
  // while Meta hasn't approved them, the sends fall back to those (rsvp-buttons.ts withAnswerButtons)
  INVITES_WHATSAPP_LINK_TEMPLATE: z.string().trim().default(''),
  INVITES_WHATSAPP_REMINDER_LINK_TEMPLATE: z.string().trim().default(''),
  // the reminder before the event (the date, time and place) to guests who are coming
  INVITES_WHATSAPP_EVENT_TEMPLATE: z.string().trim().default(''),
  // the update when the event's details changed, to everyone who has the invitation (docs §15)
  INVITES_WHATSAPP_UPDATE_TEMPLATE: z.string().trim().default(''),
  // the thank-you after the event, without an album
  INVITES_WHATSAPP_THANKS_TEMPLATE: z.string().trim().default(''),
  // the alert to a host whose scheduled send didn't go out (features/scheduler, docs/whatsapp-setup.md
  // §14), to the phone on their account, once Meta approved it; empty: the email only
  INVITES_WHATSAPP_HOST_ALERT_TEMPLATE: z.string().trim().default(''),
  // the host's delivery report (docs/whatsapp-setup.md §20) on WhatsApp, once Meta approved it; empty:
  // the email only
  INVITES_WHATSAPP_DELIVERY_TEMPLATE: z.string().trim().default(''),
  INVITES_WHATSAPP_API_VERSION: z.string().trim().min(2).default('v26.0'),
  INVITES_WHATSAPP_API_BASE: z
    .url()
    .default('https://graph.facebook.com')
    .transform((u) => u.replace(/\/+$/, '')),
  // Meta's marketing-message rate for Israel (per delivered template, USD) and the shekel rate
  INVITES_WHATSAPP_PRICE_USD: z.coerce.number().positive().default(0.0353),
  INVITES_USD_TO_ILS: z.coerce.number().positive().default(3.7),

  // ── payments: PayPlus (Israeli gateway: cards, Bit, Apple/Google Pay, invoices) ──
  INVITES_PAYPLUS_API_KEY: z.string().default(''),
  INVITES_PAYPLUS_SECRET_KEY: z.string().default(''),
  INVITES_PAYPLUS_PAGE_UID: z.string().default(''),
  INVITES_PAYPLUS_SANDBOX: flag(false),
  INVITES_PAYPLUS_API_BASE: z.string().default(''),
  // ── payments: Tranzila (docs/billing-setup.md): the card is typed in Tranzila's iframe on the
  // iframe terminal, which hands back a token; the token terminal charges it (the first payment and
  // every month) through the API. With the API keys set, new purchases go through Tranzila.
  INVITES_TRANZILA_TERMINAL: z.string().trim().default('badookinvit'),
  INVITES_TRANZILA_TOKEN_TERMINAL: z.string().trim().default('badookinvittok'),
  INVITES_TRANZILA_APP_KEY: z.string().trim().default(''),
  INVITES_TRANZILA_SECRET: z.string().trim().default(''),
  // what the iframe does with the card: VK holds the sum (J5, which our server then takes) and makes a
  // token; NK checks it (J2, nothing held) and makes a token; K only makes a token
  INVITES_TRANZILA_TRANMODE: z.enum(['VK', 'NK', 'K']).default('VK'),
  INVITES_TRANZILA_API_BASE: z
    .url()
    .default('https://api.tranzila.com')
    .transform((u) => u.replace(/\/+$/, '')),
  INVITES_TRANZILA_IFRAME_BASE: z
    .url()
    .default('https://directng.tranzila.com')
    .transform((u) => u.replace(/\/+$/, '')),
  // Apple Pay and Google Pay buttons in the iframe (apple_pay=1, google_pay=1): on, now that Tranzila
  // has enabled them on the iframe terminal; set to 0 to take a button off
  INVITES_TRANZILA_APPLE_PAY: flag(true),
  INVITES_TRANZILA_GOOGLE_PAY: flag(true),
  // Apple Pay's domain file (/.well-known/apple-developer-merchantid-domain-association) as Tranzila
  // gives it; empty: taken from Tranzila's public copy
  INVITES_TRANZILA_APPLE_PAY_FILE: z.string().trim().default(''),
  INVITES_TRANZILA_APPLE_PAY_FILE_URL: z
    .url()
    .default('https://api.tranzila.com/assets/apple_pay/merchant_authentication_file.zip'),
  // ── payments: Stripe (docs/stripe-setup.md): Badook's one account, where this system is "rsvp". The two
  // secrets are set here or in the Supabase Vault, under the same names.
  INVITES_STRIPE_SECRET_KEY: z.string().trim().default(''),
  INVITES_STRIPE_WEBHOOK_SECRET: z.string().trim().default(''),
  // whose new purchases go through Stripe: off, the platform's admins (to try it), or all. A test key on a
  // public address is for admins only, even with "all"
  INVITES_STRIPE: z.preprocess((v) => v || undefined, z.enum(['off', 'admins', 'all']).default('admins')),
  INVITES_STRIPE_API_BASE: z
    .url()
    .default('https://api.stripe.com')
    .transform((u) => u.replace(/\/+$/, '')),
  // local / end-to-end tests only: a fake checkout page instead of PayPlus
  INVITES_BILLING_TEST_MODE: flag(false),
  // monthly plan prices in shekels, VAT included
  INVITES_PRICE_PRO: z.coerce.number().nonnegative().default(49),
  INVITES_PRICE_BUSINESS: z.coerce.number().nonnegative().default(149),

  // ── partners: Badook Events opens users here (server to server) ──
  INVITES_PARTNER_API_KEY: z.string().default(''),

  // ── marketing measurement (features/marketing, docs/marketing-tracking.md) ──
  // the Google Tag Manager container the public site reports to, for visitors who allow it, and the ISO
  // date the policies that disclose it take effect; off unless both are set (a value that isn't one: off)
  INVITES_GTM_ID: z
    .string()
    .trim()
    .regex(/^GTM-[A-Z0-9]{4,12}$/)
    .or(z.literal(''))
    .catch('')
    .default(''),
  INVITES_MARKETING_EFFECTIVE: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .or(z.literal(''))
    .catch('')
    .default(''),

  // ── legal pages: the operator's details (shown only when set) ──
  INVITES_LEGAL_NAME: z.string().default(''),
  INVITES_LEGAL_ID: z.string().default(''),
  INVITES_LEGAL_ADDRESS: z.string().default(''),
  INVITES_LEGAL_PHONE: z.string().default(''),
  INVITES_ACCESSIBILITY_COORDINATOR: z.string().default(''),
  INVITES_ACCESSIBILITY_PHONE: z.string().default(''),
  INVITES_ACCESSIBILITY_EMAIL: z.union([z.email(), z.literal('')]).default(''),
  // legal documents, version 2 (docs/legal/README.md): off until the owner approves the texts. It turns
  // on only when the operator's details above and the effective date below are all set — a blank
  // identity is never published. INVITES_LEGAL_V2_EFFECTIVE is the ISO date the version takes effect.
  INVITES_LEGAL_V2: flag(false),
  INVITES_LEGAL_V2_EFFECTIVE: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')]).default(''),
  // the date of the last manual accessibility review (ISO); the statement mentions one only if set
  INVITES_ACCESSIBILITY_REVIEW_DATE: z
    .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')])
    .default(''),
  // where privacy and media requests are received, when it is not the support address (optional)
  INVITES_PRIVACY_EMAIL: z.union([z.email(), z.literal('')]).default(''),
});

export type ServerEnv = z.infer<typeof ServerEnvSchema>;

let cached: ServerEnv | undefined;

/** The WhatsApp templates' names as the code has them (unless the override says the variables). */
export function withCodeTemplates(env: ServerEnv): ServerEnv {
  return env.INVITES_WHATSAPP_TEMPLATES_FROM_ENV ? env : { ...env, ...WHATSAPP_TEMPLATES };
}

export function serverEnv(): ServerEnv {
  if (!cached) {
    const blankToUndefined = Object.fromEntries(
      Object.entries(process.env).map(([k, v]) => [k, v === '' ? undefined : v]),
    );
    cached = withCodeTemplates(ServerEnvSchema.parse(blankToUndefined));
  }
  return cached;
}
