import type { Locale } from '@/features/invitations/contracts/types';
import {
  ALBUM_TEMPLATE_TEXT,
  EVENT_TEMPLATE_TEXT,
  fillTemplate,
  REMINDER_TEMPLATE_TEXT,
  TEMPLATE_TEXT,
  LEGACY_TEXT,
  LINK_TEXT,
  THANKS_TEMPLATE_TEXT,
  UPDATE_TEMPLATE_TEXT,
  type TemplateText,
} from './template-text';

/**
 * The messages the system's WhatsApp number can send to an event's guests — each one a fixed,
 * Meta-approved template (docs/whatsapp-setup.md), so a host picks a message and its recipients, never
 * free text: WhatsApp only lets a business start a conversation with an approved template. The send
 * screen, the scheduled stages and their previews all read this table. Isomorphic.
 */

export const MESSAGE_KINDS = [
  'invitation',
  'reminder',
  'event_reminder',
  'event_update',
  'thanks',
  'album',
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
export const isMessageKind = (v: unknown): v is MessageKind => MESSAGE_KINDS.includes(v as MessageKind);

/** The messages whose approved words ask the guest to answer: only for an event that takes replies. */
export const asksReply = (kind: MessageKind) => kind === 'invitation' || kind === 'reminder';

/** What a message is for: how the template picker groups them. */
export type MessageCategory = 'invitations' | 'followups' | 'reminders' | 'updates' | 'thanks' | 'album';
export const MESSAGE_CATEGORY: Record<MessageKind, MessageCategory> = {
  invitation: 'invitations',
  reminder: 'followups',
  event_reminder: 'reminders',
  event_update: 'updates',
  thanks: 'thanks',
  album: 'album',
};

/** Each template in each language, as WhatsApp shows it (template-text.ts). */
export const MESSAGE_TEXT: Record<MessageKind, Record<Locale, TemplateText>> = {
  invitation: TEMPLATE_TEXT,
  reminder: REMINDER_TEMPLATE_TEXT,
  event_reminder: EVENT_TEMPLATE_TEXT,
  event_update: UPDATE_TEMPLATE_TEXT,
  thanks: THANKS_TEMPLATE_TEXT,
  album: ALBUM_TEMPLATE_TEXT,
};

/**
 * Where a message's button leads: the guest's personal invitation, the way to the event (navigation:
 * /e/<slug>/way), the album, or nowhere (no button).
 */
export type MessageLink = 'invitation' | 'way' | 'album';
export const MESSAGE_LINK: Record<MessageKind, MessageLink | null> = {
  invitation: 'invitation',
  reminder: 'invitation',
  event_reminder: 'way',
  // the changed details are on the guest's own invitation, where they can also change their answer
  event_update: 'invitation',
  thanks: null,
  album: 'album',
};

/**
 * An event's values for its messages in one language: the hosts, the event with its preposition
 * ("לחתונה"), the date, when and where ("יום שלישי, 17 בנובמבר · 19:30 · גן האירועים"), and where the
 * guests celebrated ("בחתונה שלנו").
 */
export interface EventValues {
  hosts: string;
  event: string;
  date: string;
  when: string;
  phrase: string;
  /** the guest's link after "/i/" (the preview shows the invitation's own) */
  link?: string;
}

/** A template's positional values ({{1}}, {{2}}…) for one guest. */
export function messageParams(kind: MessageKind, guest: string, v: EventValues): string[] {
  switch (kind) {
    case 'invitation':
    case 'reminder':
      // {{5}}: the guest's own link, in the text of the templates with answer buttons (§19) — only
      // those: the first templates have four values and a link button
      return v.link === undefined
        ? [guest, v.hosts, v.event, v.date]
        : [guest, v.hosts, v.event, v.date, v.link];
    case 'event_reminder':
    case 'event_update':
      return [guest, v.hosts, v.event, v.when];
    case 'thanks':
    case 'album':
      return [guest, v.phrase, v.hosts];
  }
}

/** A message as the guest will see it: its text filled in, its footer and its button. */
export interface RenderedMessage {
  body: string;
  footer: string;
  button: string | null;
  /** the picture at the top (the invitation with the answer buttons: its share picture) */
  image?: string | null;
  /** the quick-reply buttons above the link (the invitation and the RSVP follow-up) */
  replies?: readonly [string, string, string];
  link: MessageLink | null;
}

export function renderMessage(
  kind: MessageKind,
  locale: Locale,
  guest: string,
  v: EventValues,
  /**
   * the message goes with the answer buttons (its template is the one that has them: buttonKinds in
   * sender.ts, hub.rsvpButtons on the screens). Always given: a preview that guessed showed words the
   * guests never got.
   */
  buttons: boolean,
  /**
   * the guest is invited with more than one person (rsvp-buttons.ts withAnswerButtons): the same
   * message without the answer buttons, the count theirs to give at the link
   */
  linkOnly = false,
): RenderedMessage {
  // the invitation and the RSVP reminder before their templates with answer buttons are the ones
  // in use: the first templates' words, with the link button
  const t =
    !buttons && (kind === 'invitation' || kind === 'reminder')
      ? (LEGACY_TEXT[kind][locale] ?? MESSAGE_TEXT[kind][locale])
      : linkOnly && (kind === 'invitation' || kind === 'reminder')
        ? (LINK_TEXT[kind][locale] ?? MESSAGE_TEXT[kind][locale])
        : MESSAGE_TEXT[kind][locale];
  return {
    body: fillTemplate(t.body, messageParams(kind, guest, v)),
    footer: t.footer,
    button: t.button,
    ...(t.replies ? { replies: t.replies } : {}),
    link: MESSAGE_LINK[kind],
  };
}
