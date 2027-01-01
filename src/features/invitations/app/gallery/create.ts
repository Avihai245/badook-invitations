import { upgradeReason, type UpgradeReason } from '@/features/billing/UpgradeDialog.client';
import { marketing } from '@/features/marketing/events';
import { templateKeyFor } from '@/features/planning/templates';
import { DEFAULT_TOOLS } from '../../lib/tools';
import type { EventType, L10n, Locale } from '../../contracts/types';
import { clearAnswers, planInit, type StartAnswers } from '../onboarding/answers';
import { saveEventTools } from '../tools/ToolsPicker';

/** What the create API takes (POST /api/invitations). */
export interface NewInvitation {
  templateId: string;
  eventType: EventType;
  locales: Locale[];
  defaultLocale: Locale;
  hosts: { primary: L10n; secondary: L10n | null; parents: L10n | null };
  age: number | null;
  paletteId: string | null;
  fontPairId: string | null;
  date: string;
  startTime: string;
  timezone: string;
}

export type Created =
  | { kind: 'created'; id: string }
  | { kind: 'signed_out' }
  | { kind: 'limit'; reason: UpgradeReason }
  | { kind: 'failed' };

/**
 * Creates the invitation (the gallery's "use this design" and its create wizard), then what the host
 * said they need — the start wizard's answers, when they are about this kind of event; straight from
 * the gallery: the invitation — and the plan when they asked for one, with the budget and guest count
 * they gave (a convenience: the invitation exists either way).
 */
export async function createInvitation(
  invitation: NewInvitation,
  answers: StartAnswers | null,
): Promise<Created> {
  try {
    const res = await fetch('/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(invitation),
    });
    if (res.status === 401) return { kind: 'signed_out' };
    const body = (await res.json().catch(() => null)) as { ok?: boolean; id?: string } | null;
    const reason = upgradeReason(res.status, body);
    if (reason) return { kind: 'limit', reason };
    if (!res.ok || !body?.ok || !body.id) return { kind: 'failed' };
    marketing('inv_create_invitation');
    const { eventType } = invitation;
    const fromStart = answers?.eventType === eventType ? answers : null;
    const tools = fromStart?.tools ?? DEFAULT_TOOLS;
    await saveEventTools(body.id, tools);
    if (fromStart && tools.includes('plan'))
      await fetch(`/api/invitations/${body.id}/planning`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(planInit(fromStart, templateKeyFor(eventType) ?? 'blank')),
      }).catch(() => null);
    clearAnswers();
    return { kind: 'created', id: body.id };
  } catch {
    return { kind: 'failed' };
  }
}
