import 'server-only';
import { serverEnv } from '@/lib/env';

/**
 * Session recordings on this deployment (docs/session-recording.md): the Microsoft Clarity project the
 * site reports to, and the day the policies that disclose it take effect. Off (null) unless both are set.
 */
export function recordingConfig(): { projectId: string; effective: string } | null {
  const env = serverEnv();
  return env.INVITES_CLARITY_ID && env.INVITES_CLARITY_EFFECTIVE
    ? { projectId: env.INVITES_CLARITY_ID, effective: env.INVITES_CLARITY_EFFECTIVE }
    : null;
}
