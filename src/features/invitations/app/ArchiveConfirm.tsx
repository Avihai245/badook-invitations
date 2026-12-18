'use client';

import type { RefObject } from 'react';
import { Button, Dialog } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { hostsLine } from '../lib/text';
import type { InvitationSummary } from '../server/host-db';

/**
 * Archiving asks first: a published invitation goes offline for its guests at once, so one stray
 * tap shouldn't do it. Restoring stays a single tap (nothing is lost by it).
 */
export function ArchiveConfirm({
  item,
  onConfirm,
  onClose,
  returnFocus,
}: {
  item: Pick<InvitationSummary, 'hosts' | 'locales' | 'defaultLocale' | 'eventType' | 'status'>;
  onConfirm: () => void;
  onClose: () => void;
  /** opened from a ⋯ menu: its button (the menu's item is gone by the time the window closes) */
  returnFocus?: RefObject<HTMLElement | null>;
}) {
  const { t, locale, fmt } = useUi();
  const C = t.list.confirmArchive;
  const loc = item.locales.includes(locale) ? locale : item.defaultLocale;
  const name = hostsLine(item.hosts, loc) || t.eventTypes[item.eventType];
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      returnFocus={returnFocus}
      title={fmt(C.title, { name })}
      description={item.status === 'published' ? C.live : C.draft}
      closeLabel={t.common.close}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button
            variant="danger"
            data-testid="archive-confirm"
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {C.confirm}
          </Button>
        </>
      }
    />
  );
}
