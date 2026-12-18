'use client';

import { purgeThreads } from '@/features/agent/client/store';
import { CreditCard, KeyRound, Save, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type FormEvent } from 'react';
import { Button, Card, Checkbox, Dialog, Field, Hint, Input, PageTitle, useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { HelpFor } from '@/features/invitations/app/HelpFor';

export interface AccountScreenData {
  email: string;
  fullName: string;
  phone: string;
  provider: 'email' | 'google' | 'partner';
  plan: string;
}

/** /app/account: name and phone, how the host signs in, the plan, and deleting the account. */
export function AccountScreen({ data }: { data: AccountScreenData }) {
  const { t } = useUi();
  const a = t.accountPage;
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // the dialog has no trigger of its own: focus goes back to the button that opened it
  const opener = useRef<HTMLElement | null>(null);
  const closeConfirm = () => {
    setConfirming(false);
    // each opening asks again
    setUnderstood(false);
  };

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setSaving(true);
    setPhoneError(null);
    const res = await fetch('/api/account', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fullName: String(form.get('fullName') ?? ''),
        phone: String(form.get('phone') ?? ''),
      }),
    }).catch(() => null);
    setSaving(false);
    const body = (await res?.json().catch(() => null)) as { fields?: string[] } | null;
    if (res?.ok) return toast({ title: a.saved, variant: 'success' });
    if (body?.fields?.includes('phone')) return setPhoneError(a.badPhone);
    toast({ title: a.error, variant: 'danger' });
  };

  const remove = async () => {
    setDeleting(true);
    const res = await fetch('/api/account/delete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => null)) as { chargeStopped?: boolean; code?: string } | null;
    // the sign-in page confirms it (and says so when the monthly charge is left to support)
    if (res?.ok) {
      // the conversations with the smart agent that this browser keeps go with the account
      purgeThreads(null);
      return window.location.assign(`/login?deleted=${body?.chargeStopped === false ? 'charge' : '1'}`);
    }
    setDeleting(false);
    // staff viewing as the customer: refused on purpose, and trying again won't help
    toast({ title: body?.code === 'acting_as' ? a.actingAs : a.error, variant: 'danger' });
  };

  return (
    <div className="mx-auto max-w-[1760px] px-4 pt-8 pb-16 sm:px-6">
      <div className="flex items-center gap-1">
        <PageTitle>{a.title}</PageTitle>
        <HelpFor area="account" />
      </div>
      <p className="mt-1 text-muted">{a.subtitle}</p>

      {/* wide screens: the details beside the plan, the password and deleting — the page's full width */}
      <div className="mt-6 grid items-start gap-4 xl:grid-cols-2 xl:gap-6">
        <Card padding="lg">
          <h2 className="text-[17px] font-bold">{a.profile}</h2>
          <form
            onSubmit={(e) => void save(e)}
            className="mt-4 flex flex-col gap-4"
            data-testid="profile-form"
          >
            <Field label={a.fullName}>
              <Input name="fullName" defaultValue={data.fullName} maxLength={120} autoComplete="name" />
            </Field>
            <Field label={a.phone} help={a.phoneHint} error={phoneError ?? undefined}>
              <Input
                name="phone"
                type="tel"
                dir="ltr"
                defaultValue={data.phone}
                maxLength={40}
                autoComplete="tel"
              />
            </Field>
            <Field label={a.email}>
              <Input value={data.email} readOnly dir="ltr" />
            </Field>
            <p className="text-[14px]">
              <span className="text-muted">{a.signIn}: </span>
              <span className="font-semibold">{a.providers[data.provider]}</span>
            </p>
            <div>
              <Hint text={a.help.save}>
                <Button type="submit" icon={<Save />} loading={saving}>
                  {a.save}
                </Button>
              </Hint>
            </div>
          </form>
        </Card>

        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Card padding="lg" className="flex flex-col items-start gap-2">
              <p className="text-[13px] font-semibold text-muted">{a.plan}</p>
              <p className="text-[20px] font-bold">{data.plan}</p>
              <Button variant="secondary" size="sm" icon={<CreditCard />} asChild>
                <Link href="/app/billing">{a.planLink}</Link>
              </Button>
            </Card>
            {data.provider === 'email' ? (
              <Card padding="lg" className="flex flex-col items-start gap-2">
                <p className="text-[13px] font-semibold text-muted">{a.password}</p>
                <Button variant="secondary" size="sm" icon={<KeyRound />} asChild>
                  <Link href="/auth/update-password">{a.passwordLink}</Link>
                </Button>
              </Card>
            ) : null}
          </div>

          <Card padding="lg" className="mt-4 border-danger-line xl:mt-2">
            <h2 className="text-[17px] font-bold text-danger">{a.danger}</h2>
            <p className="mt-2 text-[14px] text-pretty text-muted">{a.dangerBody}</p>
            <Hint text={a.help.delete}>
              <Button
                variant="danger"
                className="mt-4"
                icon={<Trash2 />}
                onClick={(e) => {
                  opener.current = e.currentTarget;
                  setConfirming(true);
                }}
              >
                {a.delete}
              </Button>
            </Hint>
          </Card>
        </div>
      </div>

      {confirming ? (
        <Dialog
          open
          onOpenChange={(open) => !open && !deleting && closeConfirm()}
          returnFocus={opener}
          title={a.confirmTitle}
          description={a.dangerBody}
          closeLabel={t.common.close}
          footer={
            <>
              <Button variant="ghost" disabled={deleting} onClick={closeConfirm}>
                {a.keep}
              </Button>
              <Button
                variant="danger"
                disabled={!understood}
                loading={deleting}
                onClick={() => void remove()}
              >
                {deleting ? a.deleting : a.confirm}
              </Button>
            </>
          }
        >
          <Checkbox checked={understood} onCheckedChange={setUnderstood} label={a.confirmCheck} />
        </Dialog>
      ) : null}
    </div>
  );
}
