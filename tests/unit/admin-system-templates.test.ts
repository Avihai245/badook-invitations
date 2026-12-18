import { describe, expect, it, vi } from 'vitest';
import { systemEn } from '@/features/admin/i18n/system.en';
import { systemHe } from '@/features/admin/i18n/system.he';

// The console's system page (features/admin/server/system.ts): every WhatsApp template the system's
// number sends is listed as set up or not — the reminders, the thank-yous, the album's and the hosts'
// alert too, not only the invitation's, the table number's and the gallery link's.

vi.mock('server-only', () => ({}));
vi.mock('@/features/billing/server/billing', () => ({ billingMode: async () => 'live' }));
vi.mock('@/features/billing/server/payplus', () => ({ payplusConfigured: () => false }));
vi.mock('@/features/billing/server/tranzila', () => ({
  tranzilaKeys: async () => null,
  walletsEnabled: () => ({ applePay: false, googlePay: false }),
}));
vi.mock('@/features/invitations/templates/seed-data', () => ({ seedVersion: () => 'seed-1' }));
vi.mock('@/features/support/chat', () => ({ chatProvider: () => null }));
vi.mock('@/features/whatsapp/cloud-api', () => ({ cloudApiConfigured: () => true }));
const env: Record<string, unknown> = {
  INVITES_WHATSAPP_TEMPLATE: 'badook_invitation',
  INVITES_WHATSAPP_TABLE_TEMPLATE: 'badook_table',
  INVITES_WHATSAPP_GALLERY_TEMPLATE: '',
  INVITES_WHATSAPP_REMINDER_TEMPLATE: 'badook_rsvp_reminder',
  INVITES_WHATSAPP_EVENT_TEMPLATE: 'badook_event_reminder',
  INVITES_WHATSAPP_THANKS_TEMPLATE: '',
  INVITES_WHATSAPP_ALBUM_TEMPLATE: 'badook_album',
  INVITES_WHATSAPP_HOST_ALERT_TEMPLATE: 'badook_host_alert',
  INVITES_WHATSAPP_TEMPLATE_LANGS: 'he,en',
  INVITES_FACE_ALBUMS: false,
  INVITES_JOBS_FALLBACK: false,
};
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));

const { deployment } = await import('@/features/admin/server/system');

describe('the WhatsApp templates on the system page', () => {
  it('each one the system sends, set up or not', async () => {
    const dep = await deployment(new Date('2026-12-13T10:00:00Z'));
    expect(dep.services.templates).toEqual({
      invitation: true,
      table: true,
      gallery: false,
      reminder: true,
      eventReminder: true,
      thanks: false,
      album: true,
      hostAlert: true,
    });
  });

  it('each has a name in both languages', () => {
    for (const k of ['Reminder', 'EventReminder', 'Thanks', 'Album', 'HostAlert'] as const) {
      expect(systemHe.services.names[`template${k}`]).toBeTruthy();
      expect(systemEn.services.names[`template${k}`]).toBeTruthy();
    }
  });
});
