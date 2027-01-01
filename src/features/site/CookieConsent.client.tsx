'use client';

import { Cookie } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/app/Button';
import { Switch } from '@/components/app/Switch';
import { cn } from '@/components/app/utils';
import { useUi } from '@/lib/i18n/client';
import { mediaAllowed, readConsent, saveConsent, useConsent } from './consent';
import { asksFirst } from './region';

const OPEN = 'cookies:open';

/** The footer's "cookie settings": opens the banner on its settings. */
export function CookieSettingsButton({ label, className }: { label: string; className?: string }) {
  return (
    <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(OPEN))}>
      {label}
    </button>
  );
}

/**
 * The banner: shown until the visitor chooses; "settings" lists the categories with switches. Essential
 * cookies are always on; external content on the site's own pages (the home page's background video and
 * live sample from YouTube's privacy-enhanced mode, Vimeo, Google Maps) is on unless turned off.
 *
 * With `marketing` (this deployment measures its campaigns: features/marketing) or `recording` (it records
 * visits: features/recording), which run whatever is done here, it is one line that says so and a button that
 * closes it; the settings list them as always on. Where a permission is needed first (region.ts) they are
 * categories of their own, off unless allowed, and a choice made before they existed is asked again.
 */
export function CookieConsent({
  marketing: offered = false,
  recording: records = false,
}: {
  marketing?: boolean;
  recording?: boolean;
}) {
  const { t } = useUi();
  const c = t.site.cookies;
  const consent = useConsent();
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [media, setMedia] = useState(true);
  const [marketing, setMarketing] = useState(false);
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    setMounted(true);
    const onOpen = () => {
      const now = readConsent();
      setMedia(mediaAllowed(now));
      setMarketing(now?.marketing === true);
      setRecording(now?.recording === true);
      setDetail(true);
      setOpen(true);
    };
    window.addEventListener(OPEN, onOpen);
    return () => window.removeEventListener(OPEN, onOpen);
  }, []);

  const informs = mounted && (offered || records) && !asksFirst();
  const chosen = informs
    ? !!consent?.seen
    : !!consent &&
      (!offered || consent.marketing !== undefined) &&
      (!records || consent.recording !== undefined);
  if (!mounted || (chosen && !open)) return null;
  const close = (allowMedia: boolean) => {
    saveConsent({ media: allowMedia, seen: true });
    setOpen(false);
    setDetail(false);
  };
  if (informs && !detail)
    return (
      <section
        role="region"
        aria-label={c.label}
        data-testid="cookie-banner"
        data-cookie-notice=""
        className="site-swap fixed inset-x-3 bottom-3 z-[60] mx-auto flex w-fit max-w-[560px] items-center gap-3 rounded-[14px] border border-line bg-surface py-1.5 ps-4 pe-2 shadow-[0_12px_32px_-12px_rgba(28,25,23,0.35)] sm:bottom-5"
      >
        <p className="text-[13px] text-pretty text-muted">
          {c.notice}{' '}
          <Link
            href="/cookies"
            prefetch={false}
            className="font-semibold text-brand-deep underline underline-offset-2"
          >
            {c.policy}
          </Link>
        </p>
        <Button size="sm" variant="ghost" className="shrink-0" onClick={() => close(mediaAllowed(consent))}>
          {c.gotIt}
        </Button>
      </section>
    );
  const choose = (allowMedia: boolean, allowMarketing: boolean, allowRecording: boolean) => {
    saveConsent({
      media: allowMedia,
      ...(offered ? { marketing: allowMarketing } : {}),
      ...(records ? { recording: allowRecording } : {}),
    });
    setOpen(false);
    setDetail(false);
  };

  return (
    <section
      role="region"
      aria-label={c.label}
      data-testid="cookie-banner"
      className="site-swap fixed inset-x-3 bottom-3 z-[60] mx-auto max-w-[680px] rounded-[18px] border border-line bg-surface p-5 shadow-[0_24px_60px_-12px_rgba(28,25,23,0.35)] sm:inset-x-6 sm:bottom-6"
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-brand"
        >
          <Cookie className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-bold">{c.title}</h2>
          {detail ? (
            <ul className="mt-3 flex flex-col gap-3">
              <li className="flex items-start justify-between gap-4 rounded-card bg-canvas p-3">
                <div>
                  <p className="text-[14px] font-semibold">{c.categories.necessary.title}</p>
                  <p className="mt-0.5 text-[13px] text-muted">{c.categories.necessary.body}</p>
                </div>
                <span className="shrink-0 text-[12px] font-semibold text-success">
                  {c.categories.necessary.always}
                </span>
              </li>
              <li className="flex items-start justify-between gap-4 rounded-card bg-canvas p-3">
                <div>
                  <p id="cookie-media" className="text-[14px] font-semibold">
                    {c.categories.media.title}
                  </p>
                  <p className="mt-0.5 text-[13px] text-muted">{c.categories.media.body}</p>
                </div>
                <Switch
                  checked={media}
                  onCheckedChange={setMedia}
                  label={c.categories.media.title}
                  aria-labelledby="cookie-media"
                  className="mt-1 shrink-0"
                />
              </li>
              {informs ? (
                <li className="flex items-start justify-between gap-4 rounded-card bg-canvas p-3">
                  <div>
                    <p className="text-[14px] font-semibold">{c.categories.measurement.title}</p>
                    <p className="mt-0.5 text-[13px] text-muted">{c.categories.measurement.body}</p>
                  </div>
                  <span className="shrink-0 text-[12px] font-semibold text-success">
                    {c.categories.necessary.always}
                  </span>
                </li>
              ) : null}
              {offered && !informs ? (
                <li className="flex items-start justify-between gap-4 rounded-card bg-canvas p-3">
                  <div>
                    <p id="cookie-marketing" className="text-[14px] font-semibold">
                      {c.categories.marketing.title}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted">{c.categories.marketing.body}</p>
                  </div>
                  <Switch
                    checked={marketing}
                    onCheckedChange={setMarketing}
                    label={c.categories.marketing.title}
                    aria-labelledby="cookie-marketing"
                    className="mt-1 shrink-0"
                  />
                </li>
              ) : null}
              {records && !informs ? (
                <li className="flex items-start justify-between gap-4 rounded-card bg-canvas p-3">
                  <div>
                    <p id="cookie-recording" className="text-[14px] font-semibold">
                      {c.categories.recording.title}
                    </p>
                    <p className="mt-0.5 text-[13px] text-muted">{c.categories.recording.body}</p>
                  </div>
                  <Switch
                    checked={recording}
                    onCheckedChange={setRecording}
                    label={c.categories.recording.title}
                    aria-labelledby="cookie-recording"
                    className="mt-1 shrink-0"
                  />
                </li>
              ) : null}
            </ul>
          ) : (
            <p className="mt-1 text-[14px] text-pretty text-muted">
              {offered ? c.bodyMarketing : c.body} {records ? `${c.bodyRecording} ` : ''}
              <Link
                href="/cookies"
                prefetch={false}
                className="font-semibold text-brand-deep underline underline-offset-2"
              >
                {c.policy}
              </Link>
            </p>
          )}
          <div className={cn('mt-4 flex flex-wrap gap-2', detail && 'justify-end')}>
            {detail ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => (chosen ? setOpen(false) : setDetail(false))}
                >
                  {c.back}
                </Button>
                <Button
                  size="sm"
                  onClick={() => (informs ? close(media) : choose(media, marketing, recording))}
                >
                  {c.save}
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" onClick={() => choose(true, true, true)}>
                  {c.acceptAll}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => choose(false, false, false)}>
                  {c.necessaryOnly}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDetail(true)}>
                  {c.settings}
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
