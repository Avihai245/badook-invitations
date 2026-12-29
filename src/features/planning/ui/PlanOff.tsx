'use client';

import { ClipboardList } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, EmptyState, useToast } from '@/components/app';
import { ToolUpsell } from '@/features/billing/AiUpsell.client';
import { hostApi, loginUrl } from '@/features/invitations/app/api';
import { useUi } from '@/lib/i18n/client';

/**
 * Planning is off for the event: not in the host's plan (what it does, and the way to upgrade), or
 * switched off by them, with a way to switch it back on (nothing was deleted).
 */
export function PlanOff({ id, why }: { id: string; why: 'switched_off' | 'plan' }) {
  const { t } = useUi();
  const O = t.planning.off;
  const { toast } = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const turnOn = async () => {
    setBusy(true);
    const res = await hostApi(`/api/invitations/${id}/features`, {
      method: 'PATCH',
      body: { feature: 'planning', off: false },
    });
    setBusy(false);
    if (res.status === 401) return window.location.assign(loginUrl());
    if (!res.ok) return toast({ title: t.common.error, variant: 'danger' });
    toast({ title: O.switchedOn, variant: 'success' });
    router.refresh();
  };
  if (why === 'plan') return <ToolUpsell tool="planning" />;
  return (
    <div className="mx-auto max-w-[1760px] px-4 pt-10 pb-16 sm:px-6">
      <EmptyState
        illustration={<ClipboardList aria-hidden className="size-10 text-muted" />}
        title={O.title}
        description={O.body}
        action={
          <Button loading={busy} onClick={() => void turnOn()}>
            {O.turnOn}
          </Button>
        }
      />
    </div>
  );
}
