/**
 * The WhatsApp templates the system sends, one per message, by name as Meta approved them
 * (docs/whatsapp-setup.md §23). Here in the code, next to what fills them: a template's name decides
 * the shape of what is sent (the invitation and the RSVP reminder ending in _v2 take the guest's link
 * as a fifth value and the three answer buttons; badook_invitation_text_v2 has no picture at the top),
 * so the names and the code that fills them change together, and the tests check every name here
 * against the templates the platform submits (features/whatsapp/meta-templates.ts).
 *
 * An override for an emergency: INVITES_WHATSAPP_TEMPLATES_FROM_ENV=on reads the names from the old
 * per-message variables (INVITES_WHATSAPP_TEMPLATE, …_REMINDER_TEMPLATE, …) instead.
 */
export const WHATSAPP_TEMPLATES = {
  /** INVITES_WHATSAPP_TEMPLATE — the invitation: the words, the guest's link, three answers, no picture */
  INVITES_WHATSAPP_TEMPLATE: 'badook_invitation_text_v2',
  /** the invitation to a guest invited with more than one person: the same words and link, no answers */
  INVITES_WHATSAPP_LINK_TEMPLATE: 'badook_invitation_link',
  /** the RSVP reminder to who hasn't answered: the guest's link and three answers */
  INVITES_WHATSAPP_REMINDER_TEMPLATE: 'badook_rsvp_reminder_v2',
  /** the RSVP reminder to a guest invited with more than one person: the guest's link, no answers */
  INVITES_WHATSAPP_REMINDER_LINK_TEMPLATE: 'badook_rsvp_reminder_link',
  /** the reminder before the event, to who's coming */
  INVITES_WHATSAPP_EVENT_TEMPLATE: 'badook_event_reminder_v2',
  /** the event's details changed */
  INVITES_WHATSAPP_UPDATE_TEMPLATE: 'badook_event_update_v2',
  /** the thank-you after the event */
  INVITES_WHATSAPP_THANKS_TEMPLATE: 'badook_thanks_v2',
  /** the thank-you with the album */
  INVITES_WHATSAPP_ALBUM_TEMPLATE: 'badook_album_v2',
  /** a guest's table number on the day */
  INVITES_WHATSAPP_TABLE_TEMPLATE: 'badook_table_v2',
  /** a guest's link to the live gallery */
  INVITES_WHATSAPP_GALLERY_TEMPLATE: 'badook_gallery_v2',
  /** the host's alert that a scheduled send didn't go out */
  INVITES_WHATSAPP_HOST_ALERT_TEMPLATE: 'badook_host_alert_v2',
  /** the host's delivery report */
  INVITES_WHATSAPP_DELIVERY_TEMPLATE: 'badook_delivery_report',
} as const;

export type WhatsAppTemplateKey = keyof typeof WHATSAPP_TEMPLATES;
