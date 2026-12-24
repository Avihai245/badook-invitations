'use client';
/* eslint-disable @next/next/no-img-element -- the video's still comes from Google Drive as it is */

import { ExternalLink, Heart, Play } from 'lucide-react';
import { useState } from 'react';
import { drivePage, drivePlayer, driveStill, type PinnedVideo as Pinned } from '../../pinned';
import { useGuestText } from '../guest-text';

/**
 * Whether a tap on our cover may also start the player inside the frame. Chromium passes the tap on;
 * an iPhone doesn't, and the player would then stay black: there it opens with its own play button.
 */
const passesTheTap = () => typeof navigator !== 'undefined' && 'userAgentData' in navigator;

/**
 * The hosts' video at the top of the feed, looking like a post of theirs. It plays from Google Drive
 * inside the page; the player is loaded only when someone presses the cover.
 */
export function PinnedVideo({ video }: { video: Pinned }) {
  const { t } = useGuestText();
  const [playing, setPlaying] = useState<{ autoplay: boolean } | null>(null);
  const [still, setStill] = useState(true);
  const name = video.title || t.item.video;
  return (
    <article
      aria-label={name}
      data-pinned={video.id}
      className="overflow-hidden rounded-[24px] border border-line/60 bg-surface pb-1.5 shadow-[0_14px_40px_-26px_rgba(28,25,23,0.5)]"
    >
      <header className="flex items-center gap-2.5 px-3.5 py-3">
        <span
          aria-hidden
          className="gallery-ring grid size-[38px] shrink-0 place-items-center rounded-full p-[2px]"
        >
          <span className="grid size-full place-items-center rounded-full border-2 border-surface bg-[var(--gallery-accent)] text-[var(--gallery-accent-ink)]">
            <Heart className="size-4 fill-current" />
          </span>
        </span>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-[14px] font-semibold">{t.stories.host}</p>
          {video.title ? (
            <p className="truncate text-[12.5px] text-muted" dir="auto">
              {video.title}
            </p>
          ) : null}
        </div>
      </header>
      <div className="relative mx-2 aspect-video overflow-hidden rounded-[18px] bg-[#141210]">
        {playing ? (
          <iframe
            src={drivePlayer(video.file, playing.autoplay)}
            title={name}
            allow="autoplay; fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="no-referrer"
            className="absolute inset-0 size-full border-0"
          />
        ) : (
          <button
            type="button"
            onClick={() => setPlaying({ autoplay: passesTheTap() })}
            aria-label={`${t.pinned.play}: ${name}`}
            data-testid="pinned-play"
            className="group absolute inset-0 size-full focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-white"
          >
            {still ? (
              <img
                src={driveStill(video.file)}
                alt=""
                referrerPolicy="no-referrer"
                decoding="async"
                draggable={false}
                onError={() => setStill(false)}
                className="size-full object-cover"
              />
            ) : null}
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid size-16 place-items-center rounded-full bg-black/60 text-white ring-1 ring-white/30 transition-transform group-active:scale-95 motion-reduce:transition-none">
                <Play aria-hidden className="size-7 translate-x-[2px] fill-current" />
              </span>
            </span>
          </button>
        )}
      </div>
      <a
        href={drivePage(video.file)}
        target="_blank"
        rel="noopener noreferrer"
        className="mx-2 inline-flex min-h-11 items-center gap-1.5 rounded-[10px] px-2 text-[12.5px] text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
      >
        <ExternalLink aria-hidden className="size-3.5" />
        {t.pinned.open}
      </a>
    </article>
  );
}
