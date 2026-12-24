'use client';

import { useEffect, useRef } from 'react';

/** how long to wait before another try when a video didn't load (a crowded hall's connection) */
const RETRY_MS = [2_000, 6_000, 15_000];

/** where the picture of a video with no still is taken from: an iPhone paints a frame only when asked for a moment */
export function framed(video: string, poster: string | null | undefined): string {
  return poster || video.includes('#') ? video : `${video}#t=0.1`;
}

/**
 * A guest's video with its controls. It always shows a picture before it plays: its still, or, when the
 * phone that sent it couldn't make one, a frame from its start (without this an iPhone shows black). A
 * video that didn't load tries again by itself instead of staying a crossed-out play sign.
 */
export function GalleryVideo({
  video,
  poster,
  className,
  item,
}: {
  video: string;
  poster: string | null;
  className: string;
  item?: string;
}) {
  const el = useRef<HTMLVideoElement>(null);
  const tries = useRef(0);
  const timer = useRef(0);
  const src = framed(video, poster);

  useEffect(() => {
    tries.current = 0;
    return () => window.clearTimeout(timer.current);
  }, [src]);

  return (
    <video
      ref={el}
      src={src}
      poster={poster ?? undefined}
      controls
      playsInline
      preload="metadata"
      onLoadedData={() => {
        tries.current = 0;
      }}
      onError={() => {
        const wait = RETRY_MS[tries.current];
        // a format this browser can't play won't be playable the next time either
        if (wait === undefined || el.current?.error?.code === 3) return;
        tries.current += 1;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => el.current?.load(), wait);
      }}
      className={className}
      data-item={item}
    />
  );
}
