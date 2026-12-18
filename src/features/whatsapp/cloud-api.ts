import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { serverEnv } from '@/lib/env';

/**
 * WhatsApp Business Platform — Cloud API (graph.facebook.com), from the system's official number.
 * One fixed, Meta-approved MARKETING template (INVITES_WHATSAPP_TEMPLATE, e.g. "badook_invitation"),
 * approved in each language of INVITES_WHATSAPP_TEMPLATE_LANGS (template-text.ts):
 *   body     שלום {{1}}, הנכם מוזמנים {{3}} של {{2}} · {{4}}. … (the text: template-text.ts)
 *   button   URL  https://<public address>/i/{{1}}   ← "<slug>?g=<guest token>&lang=<language>"
 * The body is positional: 1 = the guest's name, 2 = the hosts, 3 = the event ("לחתונה"),
 * 4 = the date. See docs/whatsapp-setup.md for the template to submit.
 */

export interface TemplateMessage {
  /** E.164 (+9725…) — the API wants it without the plus */
  to: string;
  /** the template's language, as Meta's code ("he", "en_US"…) */
  language: string;
  guestName: string;
  hosts: string;
  event: string;
  date: string;
  /** appended to the template's URL button: "<slug>?g=<token>" */
  linkSuffix: string;
  /** the quick-reply buttons' payloads (coming · not coming · not sure yet), when the template has them */
  quickReplies?: string[];
  /** the header's picture (a public https URL), when the template has one */
  headerImage?: string;
  /** another template than the invitation's (the one without the answer buttons) */
  template?: string;
  /** the link is in the text ({{5}}) and the template has no button (the one without the answers) */
  linkInText?: boolean;
  /** our message id, echoed back in the status webhooks */
  ref: string;
}

/**
 * `retryable`: tried again later (with a wait). A request that may have reached Meta (a timeout, a
 * dropped connection) never is — Meta may have sent it already: it fails as 'timeout'.
 */
export type SendResult = { ok: true; id: string } | { ok: false; error: string; retryable: boolean };

/** Meta's answer when the template isn't approved in the language asked for. */
export const MISSING_TEMPLATE = 132001;
export const missingTemplate = (r: SendResult) => !r.ok && r.error.startsWith(`${MISSING_TEMPLATE}`);
/**
 * Any of Meta's template errors (132xxx: missing, still in review, paused, disabled, parameters that
 * don't match): a template that may be new or not approved yet can't be used, the one before it can.
 */
export const unusableTemplate = (r: SendResult) => !r.ok && /^132\d{3}\b/.test(r.error);

/** Meta's "slow down" answers and its own hiccups (API, WABA and pair rate limits, maintenance). */
const RETRY_LATER = new Set([4, 80007, 130429, 131016, 131048, 131056, 131057]);
/** Connections that never opened: the request didn't reach Meta. */
const NOT_CONNECTED = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

export function cloudApiConfigured(): boolean {
  const env = serverEnv();
  return !!(env.INVITES_WHATSAPP_TOKEN && env.INVITES_WHATSAPP_PHONE_NUMBER_ID);
}

/** Meta caps a text parameter at 1024 characters and rejects newlines and tabs in it. */
const param = (text: string) => ({
  type: 'text',
  text:
    text
      .replace(/[\r\n\t\v\f\u2028\u2029]+/g, ' ')
      .replace(/ {4,}/g, '   ')
      .trim()
      .slice(0, 1000) || '-',
});

export async function sendTemplate(m: TemplateMessage, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  const env = serverEnv();
  // with the answer buttons the link is in the text ({{5}}): three buttons show as they are, a fourth
  // would fold them under "See all options"; the same text without them keeps it there
  const inText = !!m.quickReplies || !!m.linkInText;
  return postTemplate(
    {
      to: m.to,
      template: m.template || env.INVITES_WHATSAPP_TEMPLATE,
      // the guest's language when the template is approved in it, else the invitation's (sender.ts)
      lang: m.language,
      body: inText
        ? [m.guestName, m.hosts, m.event, m.date, m.linkSuffix]
        : [m.guestName, m.hosts, m.event, m.date],
      button: inText ? null : m.linkSuffix,
      ...(m.quickReplies ? { quickReplies: m.quickReplies } : {}),
      ...(m.headerImage ? { headerImage: m.headerImage } : {}),
      ref: m.ref,
    },
    fetchImpl,
  );
}

/**
 * Any of the system's approved templates (the invitation's, and the table number's —
 * features/event-day): its body's positional parameters and the URL button's suffix.
 */
export interface TemplateSend {
  /** E.164 */
  to: string;
  template: string;
  lang: string;
  body: string[];
  /** appended to the template's URL button; null: the template has no button (the thank-you) */
  button: string | null;
  /** the quick-reply buttons' payloads, in their order; the URL button comes after them */
  quickReplies?: string[];
  /** the header's picture (a public https URL) */
  headerImage?: string;
  /** our message id, echoed back in the status webhooks */
  ref: string;
}

/** A template's components as the send needs them: header picture, body, quick replies, then the link. */
export function templateComponents(
  m: Pick<TemplateSend, 'body' | 'button' | 'quickReplies' | 'headerImage'>,
) {
  const replies = m.quickReplies ?? [];
  return [
    ...(m.headerImage
      ? [{ type: 'header', parameters: [{ type: 'image', image: { link: m.headerImage } }] }]
      : []),
    { type: 'body', parameters: m.body.map(param) },
    ...replies.map((payload, i) => ({
      type: 'button',
      sub_type: 'quick_reply',
      index: String(i),
      parameters: [{ type: 'payload', payload }],
    })),
    ...(m.button === null
      ? []
      : [
          {
            type: 'button',
            sub_type: 'url',
            index: String(replies.length),
            parameters: [{ type: 'text', text: m.button }],
          },
        ]),
  ];
}

export async function postTemplate(m: TemplateSend, fetchImpl: typeof fetch = fetch): Promise<SendResult> {
  const env = serverEnv();
  const url = `${env.INVITES_WHATSAPP_API_BASE}/${env.INVITES_WHATSAPP_API_VERSION}/${env.INVITES_WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const body = {
    messaging_product: 'whatsapp',
    ...(env.INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID
      ? { messaging_account_id: env.INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID }
      : {}),
    recipient_type: 'individual',
    to: m.to.replace(/^\+/, ''),
    type: 'template',
    biz_opaque_callback_data: m.ref,
    template: {
      name: m.template,
      language: { code: m.lang },
      components: templateComponents(m),
    },
  };
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.INVITES_WHATSAPP_TOKEN}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
    const code = e?.cause?.code ?? e?.code;
    if (typeof code === 'string' && NOT_CONNECTED.has(code))
      return { ok: false, error: code, retryable: true };
    return { ok: false, error: 'timeout', retryable: false };
  }
  const json = (await res.json().catch(() => null)) as {
    messages?: { id?: string }[];
    error?: {
      message?: string;
      code?: number;
      error_subcode?: number;
      error_user_msg?: string;
      error_data?: { details?: string };
    };
  } | null;
  const id = json?.messages?.[0]?.id;
  if (res.ok && id) return { ok: true, id };
  const e = json?.error;
  // the access token ended or was revoked: nothing goes out until it is replaced (Amplify's env)
  if (Number(e?.code) === 190) console.error('[whatsapp] ACCESS TOKEN INVALID OR EXPIRED (190)');
  const error =
    [e?.code, e?.error_data?.details ?? e?.message, e?.error_subcode, e?.error_user_msg]
      .filter(Boolean)
      .join(' · ') || `HTTP ${res.status}`;
  // rate limits and Meta's own hiccups: try again later; the rest won't get better
  const retryable = res.status >= 500 || res.status === 429 || RETRY_LATER.has(Number(e?.code));
  return { ok: false, error, retryable };
}

/** X-Hub-Signature-256: "sha256=" + hex HMAC-SHA256 of the raw body with the app secret. */
export function validSignature(raw: string, header: string | null, secret: string): boolean {
  if (!secret || !header?.startsWith('sha256=')) return false;
  const given = header.slice(7);
  // anything but 64 hex digits isn't a signature (and would make timingSafeEqual throw)
  if (!/^[0-9a-f]{64}$/i.test(given)) return false;
  const expected = createHmac('sha256', secret).update(raw, 'utf8').digest();
  return timingSafeEqual(Buffer.from(given, 'hex'), expected);
}

/**
 * The `value` of every change in a webhook delivery (entry[].changes[].value) that belongs to the
 * system's number. One Meta app can be subscribed to several WhatsApp accounts and numbers (other
 * businesses of the same portfolio): their customers' messages — a "STOP" to someone else's number —
 * and statuses must never reach this system. A change names its number in value.metadata.phone_number_id;
 * one that names another number is dropped (one that names none is kept, as Meta's test payloads).
 */
function changeValues(
  payload: unknown,
  phoneNumberId: string = serverEnv().INVITES_WHATSAPP_PHONE_NUMBER_ID,
): Record<string, unknown>[] {
  const entries = (payload as { entry?: unknown[] } | null)?.entry;
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry) => {
    const changes = (entry as { changes?: unknown[] } | null)?.changes;
    if (!Array.isArray(changes)) return [];
    return changes.flatMap((change) => {
      const value = (change as { value?: unknown } | null)?.value;
      if (!value || typeof value !== 'object') return [];
      const v = value as Record<string, unknown>;
      const id = (v.metadata as { phone_number_id?: unknown } | undefined)?.phone_number_id;
      if (phoneNumberId && id !== undefined && String(id) !== phoneNumberId) return [];
      return [v];
    });
  });
}

export interface StatusUpdate {
  id: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  error: string | null;
}

/** The message statuses in a webhook delivery (entry[].changes[].value.statuses[]). */
export function statusesOf(payload: unknown, phoneNumberId?: string): StatusUpdate[] {
  const out: StatusUpdate[] = [];
  for (const value of changeValues(payload, phoneNumberId)) {
    const statuses = value.statuses;
    if (!Array.isArray(statuses)) continue;
    for (const s of statuses) {
      const st = s as {
        id?: unknown;
        status?: unknown;
        errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
      };
      if (typeof st.id !== 'string' || !['sent', 'delivered', 'read', 'failed'].includes(String(st.status)))
        continue;
      const e = st.errors?.[0];
      out.push({
        id: st.id,
        status: st.status as StatusUpdate['status'],
        error: e ? [e.code, e.error_data?.details ?? e.message ?? e.title].filter(Boolean).join(' · ') : null,
      });
    }
  }
  return out;
}

export interface InboundMessage {
  /** WhatsApp's id of the message (the same message delivered twice has the same id) */
  id: string;
  /** the sender, E.164 */
  from: string;
  /** what they wrote, or the label of the button they tapped */
  text: string;
  /** a typed message, a tapped button (its payload), or anything else (a photo, a voice note…) */
  kind: 'text' | 'button' | 'other';
  /** a quick-reply button's payload, as the system set it when sending */
  payload: string | null;
  /** the message it answers (WhatsApp's id of one of the system's messages) */
  context: string | null;
  /** when the guest sent it (ISO; Meta may deliver a message again much later) */
  at?: string | null;
}

/** Meta's time of a message (Unix seconds, as a string) as ISO; null when missing or odd. */
function sentAt(v: unknown): string | null {
  const n = typeof v === 'string' && /^\d{9,11}$/.test(v) ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : null;
}

/** Messages guests sent to the system's number (entry[].changes[].value.messages[]). */
export function inboundOf(payload: unknown, phoneNumberId?: string): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const value of changeValues(payload, phoneNumberId)) {
    const messages = value.messages;
    if (!Array.isArray(messages)) continue;
    for (const m of messages) {
      const msg = m as {
        id?: unknown;
        from?: unknown;
        type?: unknown;
        timestamp?: unknown;
        context?: { id?: unknown };
        text?: { body?: unknown };
        button?: { text?: unknown; payload?: unknown };
        interactive?: { button_reply?: { id?: unknown; title?: unknown } };
      };
      const from = typeof msg.from === 'string' ? msg.from.replace(/^\+/, '') : '';
      if (!/^[1-9]\d{6,14}$/.test(from)) continue;
      const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
      const buttonPayload = str(msg.button?.payload) ?? str(msg.interactive?.button_reply?.id);
      const buttonText = str(msg.button?.text) ?? str(msg.interactive?.button_reply?.title);
      const typed = str(msg.text?.body);
      const kind: InboundMessage['kind'] = typed ? 'text' : buttonPayload || buttonText ? 'button' : 'other';
      out.push({
        id: str(msg.id) ?? `${from}:${Date.now()}`,
        from: `+${from}`,
        text: typed ?? buttonText ?? buttonPayload ?? '',
        kind,
        payload: buttonPayload,
        context: str(msg.context?.id),
        at: sentAt(msg.timestamp),
      });
    }
  }
  return out;
}

/**
 * A free-form message inside the 24 hours a guest's own message opens (no template, nothing for Meta
 * to approve): text, or text with one button that opens a link.
 */
export async function postSession(
  to: string,
  m: { text: string; link?: { label: string; url: string } },
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  const env = serverEnv();
  const url = `${env.INVITES_WHATSAPP_API_BASE}/${env.INVITES_WHATSAPP_API_VERSION}/${env.INVITES_WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const content = m.link
    ? {
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          body: { text: m.text.slice(0, 1024) },
          action: {
            name: 'cta_url',
            parameters: { display_text: m.link.label.slice(0, 20), url: m.link.url },
          },
        },
      }
    : { type: 'text', text: { body: m.text.slice(0, 4096), preview_url: false } };
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${env.INVITES_WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        ...(env.INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID
          ? { messaging_account_id: env.INVITES_WHATSAPP_MESSAGING_ACCOUNT_ID }
          : {}),
        recipient_type: 'individual',
        to: to.replace(/^\+/, ''),
        ...content,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    const json = (await res.json().catch(() => null)) as {
      messages?: { id?: string }[];
      error?: { code?: number; message?: string; error_data?: { details?: string } };
    } | null;
    const id = json?.messages?.[0]?.id;
    if (res.ok && id) return { ok: true, id };
    const e = json?.error;
    return {
      ok: false,
      error:
        [e?.code, e?.error_data?.details ?? e?.message].filter(Boolean).join(' · ') || `HTTP ${res.status}`,
      retryable: false,
    };
  } catch {
    return { ok: false, error: 'timeout', retryable: false };
  }
}
