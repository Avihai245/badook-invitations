import { ArrowRight, BookOpen, ExternalLink } from 'lucide-react';
import type { ReactNode } from 'react';
import type { UiLocale } from '@/lib/i18n/app';
import { GO_NAMES, goHref, type GoKey } from './go';
import { guideText } from './page-text';
import { shotAlt, shotFiles, type ShotId } from './shots';

/**
 * The pieces of an article that the public page and the app's help panel both show. No hooks and no
 * app components here, so the public page renders them on the server and sends no JavaScript for them.
 */

/** A step's words, its button names ("…") in bold: what to look for on the screen. */
export function Words({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/"([^"]+)"|“([^”]+)”/g)) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    parts.push(
      <b key={m.index} className="font-semibold text-ink">
        {m[0]}
      </b>,
    );
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

const CHIP =
  'inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-[13px] font-semibold transition-colors [&_svg]:size-3.5';

/** "Open in the app: Guests & sending": the screen this step is done on (the open event's, when there is one). */
export function GoChip({
  to,
  locale,
  eventId = null,
  onNavigate,
}: {
  to: GoKey;
  locale: UiLocale;
  eventId?: string | null;
  onNavigate?: () => void;
}) {
  return (
    <a
      href={goHref(to, eventId)}
      rel="nofollow"
      onClick={onNavigate}
      data-go={to}
      className={`${CHIP} border-brand-line bg-brand-soft/60 text-brand-deep hover:bg-brand-soft`}
    >
      <span className="sr-only">{guideText(locale).open} </span>
      {GO_NAMES[to][locale]}
      <ArrowRight aria-hidden className="icon-dir" />
    </a>
  );
}

/** "The full explanation: …": another article, as a link (the page) or in place (the panel's `onOpen`). */
export function SeeChip({
  title,
  locale,
  href,
  onOpen,
}: {
  title: string;
  locale: UiLocale;
  href?: string;
  onOpen?: () => void;
}) {
  const inner = (
    <>
      <BookOpen aria-hidden />
      <span className="sr-only">{guideText(locale).see} </span>
      {title}
    </>
  );
  const className = `${CHIP} border-line bg-surface text-muted hover:border-line-strong hover:text-ink text-start`;
  return href ? (
    <a href={href} className={className}>
      {inner}
    </a>
  ) : (
    <button type="button" onClick={onOpen} className={className}>
      {inner}
    </button>
  );
}

/**
 * A screenshot: the phone's on a phone, the computer's elsewhere (one of them is downloaded, when it
 * nears the screen, in a space already its size). `phoneOnly`: inside the narrow help panel. A click
 * opens it full size.
 */
export function GuideShot({
  id,
  locale,
  phoneOnly = false,
  eager = false,
}: {
  id: ShotId;
  locale: UiLocale;
  phoneOnly?: boolean;
  /** the first picture of a page, in its first screen */
  eager?: boolean;
}) {
  const files = shotFiles(id, locale);
  const main = phoneOnly ? (files?.phone ?? files?.desktop) : (files?.desktop ?? files?.phone);
  if (!main) return null;
  const phone = !phoneOnly && files?.desktop ? files.phone : undefined;
  const portrait = main.height > main.width;
  const alt = shotAlt(id)[locale];
  return (
    <figure className="w-full">
      <a
        href={main.src}
        target="_blank"
        rel="noopener"
        className={`relative block overflow-hidden rounded-[14px] border border-line bg-subtle shadow-[0_10px_30px_-18px_rgba(28,25,23,0.35)] ${
          portrait ? 'mx-auto max-w-[300px]' : 'max-sm:mx-auto max-sm:max-w-[300px]'
        }`}
      >
        <picture>
          {phone ? (
            <source media="(max-width: 639px)" srcSet={phone.src} width={phone.width} height={phone.height} />
          ) : null}
          <img
            src={main.src}
            width={main.width}
            height={main.height}
            alt={alt}
            loading={eager ? 'eager' : 'lazy'}
            decoding="async"
            className="h-auto w-full"
          />
        </picture>
      </a>
    </figure>
  );
}

/** "Do it in the app": an article's own screen, as a button. */
export function GoButton({ to, locale }: { to: GoKey; locale: UiLocale }) {
  const t = guideText(locale);
  return (
    <a
      href={goHref(to)}
      rel="nofollow"
      data-testid="guide-go"
      className="inline-flex h-11 items-center gap-2 rounded-btn bg-brand-strong px-5 text-[15px] font-semibold text-white transition-colors hover:bg-brand-deep"
    >
      {t.takeMe}
      <ExternalLink aria-hidden className="icon-dir size-4" />
    </a>
  );
}
