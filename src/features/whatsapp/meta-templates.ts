import 'server-only';
import { serverEnv } from '@/lib/env';
import {
  ALBUM_TEMPLATE_TEXT,
  DELIVERY_REPORT_TEMPLATE_TEXT,
  HOST_ALERT_TEMPLATE_TEXT,
  EVENT_TEMPLATE_TEXT,
  LINK_TEXT,
  GALLERY_TEMPLATE_TEXT,
  REMINDER_TEMPLATE_TEXT,
  TEMPLATE_TEXT,
  THANKS_TEMPLATE_TEXT,
  UPDATE_TEMPLATE_TEXT,
  type TemplateText,
} from './template-text';

/**
 * The system's templates as Meta takes them (docs/whatsapp-setup.md §19): the second generation, in
 * Hebrew and English —
 *   · badook_invitation_v2 — the event's picture, the request to confirm attendance, three answer
 *     buttons and the link — submitted as Utility, its wording factual (no "you're invited", nothing
 *     persuasive): when Meta agrees, no per-person cap. When it doesn't, Meta files it as Marketing by
 *     itself (it doesn't reject it) and nothing else changes;
 *   · badook_rsvp_reminder_v2 — the follow-up, with the same buttons, submitted the same way;
 *   · badook_invitation_link, badook_rsvp_reminder_link: the same two without the buttons, for a
 *     guest invited with more than one person (the count is given on their link);
 *   · badook_delivery_report — the host's delivery report (§20): Utility (their own send);
 *   · badook_event_reminder_v2 — a reminder of what the guest confirmed: Utility (no per-person cap);
 *   · the other guest messages again with "reply WRONG" in their footer (copied from the approved
 *     ones, the footer replaced).
 * Each template's text is template-text.ts's — the same words the screens preview.
 */

type Lang = 'he' | 'en';
const LANGS: Lang[] = ['he', 'en'];

/** Example values Meta reviews the template with (one per variable). */
const EXAMPLES: Record<Lang, { invite: string[]; when: string[]; thanks: string[] }> = {
  he: {
    invite: ['אביחי', 'נועה ואיתי', 'לחתונה', 'יום חמישי, 31 בדצמבר 2026 · 19:30 · גן האירועים'],
    when: ['אביחי', 'נועה ואיתי', 'לחתונה', 'יום חמישי, 31 בדצמבר · 19:30 · גן האירועים'],
    thanks: ['אביחי', 'בחתונה שלנו', 'נועה ואיתי'],
  },
  en: {
    invite: ['Avihai', 'Noa & Itay', 'to the wedding', 'Thursday, 31 December 2026 · 7:30 PM · The Garden'],
    when: ['Avihai', 'Noa & Itay', 'to the wedding', 'Thursday, 31 December · 7:30 PM · The Garden'],
    thanks: ['Avihai', 'at our wedding', 'Noa & Itay'],
  },
};

/** Meta wants the variables as {{1}}… and the same text as the preview. */
const body = (t: TemplateText, example: string[]) => ({
  type: 'BODY',
  text: t.body,
  example: { body_text: [example] },
});
const footer = (t: TemplateText) => ({ type: 'FOOTER', text: t.footer });

export interface TemplateDefinition {
  name: string;
  language: Lang;
  /** what we ask for; Meta decides (and says so in its answer) */
  category: 'MARKETING' | 'UTILITY';
  components: unknown[];
}

/** The new templates, built here (the copied ones come from the account: copyWithFooter). */
export function newTemplates(headerHandle: string | null): TemplateDefinition[] {
  const base = serverEnv().INVITES_PUBLIC_BASE_URL;
  const out: TemplateDefinition[] = [];
  for (const lang of LANGS) {
    const ex = EXAMPLES[lang];
    // the three answers are the only buttons (a fourth folds them under "See all options"); the
    // guest's link is in the text ({{5}})
    const answers = (t: TemplateText) => ({
      type: 'BUTTONS',
      buttons: (t.replies ?? []).map((text) => ({ type: 'QUICK_REPLY', text })),
    });
    const invite = [...ex.invite, 'noa-and-itay?g=AbCdEfGhIjKlMnOp'];
    const invitation = TEMPLATE_TEXT[lang];
    out.push({
      name: 'badook_invitation_v2',
      language: lang,
      category: 'UTILITY',
      components: [
        ...(headerHandle
          ? [{ type: 'HEADER', format: 'IMAGE', example: { header_handle: [headerHandle] } }]
          : []),
        body(invitation, invite),
        footer(invitation),
        answers(invitation),
      ],
    });
    // the same invitation without the picture at the top: the words, the guest's link and the three
    // answers only (INVITES_WHATSAPP_TEMPLATE=badook_invitation_text_v2 — invitationPicture in sender.ts)
    out.push({
      name: 'badook_invitation_text_v2',
      language: lang,
      category: 'UTILITY',
      components: [body(invitation, invite), footer(invitation), answers(invitation)],
    });
    const reminder = REMINDER_TEMPLATE_TEXT[lang];
    out.push({
      name: 'badook_rsvp_reminder_v2',
      language: lang,
      category: 'UTILITY',
      components: [body(reminder, invite), footer(reminder), answers(reminder)],
    });
    // the same invitation and follow-up without the answer buttons, for a guest invited with more than
    // one person (rsvp-buttons.ts withAnswerButtons): the words and the guest's link, the count theirs
    // to give there
    const inviteLink = LINK_TEXT.invitation[lang]!;
    out.push({
      name: 'badook_invitation_link',
      language: lang,
      category: 'UTILITY',
      components: [body(inviteLink, invite), footer(inviteLink)],
    });
    const reminderLink = LINK_TEXT.reminder[lang]!;
    out.push({
      name: 'badook_rsvp_reminder_link',
      language: lang,
      category: 'UTILITY',
      components: [body(reminderLink, invite), footer(reminderLink)],
    });
    const event = EVENT_TEMPLATE_TEXT[lang];
    out.push({
      name: 'badook_event_reminder_v2',
      language: lang,
      category: 'UTILITY',
      components: [
        body(event, ex.when),
        footer(event),
        {
          type: 'BUTTONS',
          buttons: [
            {
              type: 'URL',
              text: event.button,
              url: `${base}/e/{{1}}`,
              example: [`${base}/e/noa-and-itay/way?g=AbCdEfGhIjKlMnOp`],
            },
          ],
        },
      ],
    });
    // the update: built from its text (no host's verb to agree with one host or two)
    const update = UPDATE_TEMPLATE_TEXT[lang];
    out.push({
      name: 'badook_event_update_v2',
      language: lang,
      category: 'UTILITY',
      components: [
        body(update, ex.when),
        footer(update),
        {
          type: 'BUTTONS',
          buttons: [
            {
              type: 'URL',
              text: update.button,
              url: `${base}/i/{{1}}`,
              example: [`${base}/i/noa-and-itay?g=AbCdEfGhIjKlMnOp`],
            },
          ],
        },
      ],
    });
    // the host's alert when a scheduled send didn't go out (its wording corrected: §20)
    const alert = HOST_ALERT_TEMPLATE_TEXT[lang];
    out.push({
      name: 'badook_host_alert_v2',
      language: lang,
      category: 'UTILITY',
      components: [
        body(
          alert,
          lang === 'he'
            ? ['התזכורת לאישור הגעה', 'יום ראשון, 20 בדצמבר 10:00', 'חסרו קרדיטים: נדרשו 12, היו 3']
            : ['the RSVP reminder', 'Sunday, 20 December 10:00', 'not enough credits: 12 needed, 3 left'],
        ),
        footer(alert),
        {
          type: 'BUTTONS',
          buttons: [
            {
              type: 'URL',
              text: alert.button,
              url: `${base}/app/invitations/{{1}}`,
              example: [
                `${base}/app/invitations/00000000-0000-4000-8000-000000000000/guests/whatsapp?tab=smart`,
              ],
            },
          ],
        },
      ],
    });
    const report = DELIVERY_REPORT_TEMPLATE_TEXT[lang];
    out.push({
      name: 'badook_delivery_report',
      language: lang,
      category: 'UTILITY',
      components: [
        body(
          report,
          lang === 'he'
            ? [
                '85',
                '100',
                'ההזמנה',
                '12 עוכבו על ידי וואטסאפ, וננסה לשלוח להם שוב מחר בלי חיוב נוסף · 3 מספרים לא רשומים בוואטסאפ',
              ]
            : [
                '85',
                '100',
                'the invitation',
                '12 were held back by WhatsApp; we’ll try them again tomorrow at no extra cost · 3 numbers aren’t on WhatsApp',
              ],
        ),
        footer(report),
        {
          type: 'BUTTONS',
          buttons: [
            {
              type: 'URL',
              text: report.button,
              url: `${base}/app/invitations/{{1}}`,
              example: [`${base}/app/invitations/00000000-0000-4000-8000-000000000000/guests/whatsapp`],
            },
          ],
        },
      ],
    });
  }
  return out;
}

/** The approved templates copied as _v2 with the new footer (same body, buttons and category). */
export const COPIED: { from: string; to: string; footer: Record<Lang, string> }[] = [
  {
    from: 'badook_thanks',
    to: 'badook_thanks_v2',
    footer: { he: THANKS_TEMPLATE_TEXT.he.footer, en: THANKS_TEMPLATE_TEXT.en.footer },
  },
  {
    from: 'badook_album',
    to: 'badook_album_v2',
    footer: { he: ALBUM_TEMPLATE_TEXT.he.footer, en: ALBUM_TEMPLATE_TEXT.en.footer },
  },
  {
    from: 'badook_gallery',
    to: 'badook_gallery_v2',
    footer: { he: GALLERY_TEMPLATE_TEXT.he.footer, en: GALLERY_TEMPLATE_TEXT.en.footer },
  },
  {
    from: 'badook_table',
    to: 'badook_table_v2',
    footer: { he: THANKS_TEMPLATE_TEXT.he.footer, en: THANKS_TEMPLATE_TEXT.en.footer },
  },
];

/** An approved template's components (as Meta lists them) with the footer replaced. */
export function withFooter(components: unknown[], text: string): unknown[] {
  const rest = components.filter((c) => (c as { type?: string }).type !== 'FOOTER');
  const i = rest.findIndex((c) => (c as { type?: string }).type === 'BUTTONS');
  const f = { type: 'FOOTER', text };
  return i < 0 ? [...rest, f] : [...rest.slice(0, i), f, ...rest.slice(i)];
}
