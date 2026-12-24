'use client';

import { useState } from 'react';
import { Button, Checkbox, Dialog } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { GuestRecord } from '../../server/guests';

/**
 * Deleting guests. When some of them already have an answer it goes too, unless the host clears the
 * box: a "coming" left behind is still counted in the seating, the event day and the headcount.
 */
export function DeleteGuestsDialog({
  guests,
  onClose,
  onDelete,
}: {
  guests: GuestRecord[];
  onClose: () => void;
  onDelete: (replies: boolean) => Promise<unknown>;
}) {
  const { t, plural, number } = useUi();
  const c = t.guests.confirmDelete;
  const answers = guests.flatMap((x) => (x.response ? [x.response] : []));
  const [replies, setReplies] = useState(true);
  // on a slow connection a second press would ask again, and say that nobody was deleted
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    await onDelete(answers.length > 0 && replies);
    setBusy(false);
  };
  const coming = answers.reduce((n, r) => n + (r.attending ? r.adults + r.children : 0), 0);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={plural(c.title, guests.length, { n: number(guests.length) })}
      description={plural(c.body, guests.length)}
      closeLabel={t.common.close}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button variant="danger" loading={busy} onClick={() => void confirm()}>
            {c.confirm}
          </Button>
        </>
      }
    >
      {answers.length ? (
        <>
          <Checkbox
            checked={replies}
            disabled={busy}
            onCheckedChange={setReplies}
            label={plural(c.replies, answers.length, { n: number(answers.length) })}
          />
          {!replies && coming ? (
            <p className="mt-1 text-[13px] text-muted" role="status">
              {plural(c.repliesKept, coming, { n: number(coming) })}
            </p>
          ) : null}
        </>
      ) : null}
    </Dialog>
  );
}
