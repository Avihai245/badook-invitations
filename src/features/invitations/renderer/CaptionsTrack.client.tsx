'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Where the captions sit: the fourth line up from the video's bottom edge (WebVTT `line:-4`) — on a
 * phone held upright a caption line is about 20px, and the arrow takes the bottom 50.
 */
export const CAPTION_LINE = -4;

/**
 * The captions a little above the video's bottom edge: a full-bleed hero keeps its scroll-down arrow
 * at the bottom center (and a phone its home bar), and the words would sit under it. The document's
 * WebVTT carries no cue settings (lib/captions), so each cue gets this one — unless it has a line.
 */
export function raisedVtt(vtt: string, line: number = CAPTION_LINE): string {
  return vtt.replace(
    /^(\d[\d:.]*[ \t]+-->[ \t]+\d[\d:.]*)(.*)$/gm,
    (cue, timing: string, settings: string) =>
      /(?:^|\s)line:/.test(settings) ? cue : `${timing}${settings} line:${line}`,
  );
}

/**
 * A video's captions in the page's language (lib/captions): the WebVTT the document carries, given to
 * the <video> as its <track kind="captions">, shown — raised clear of the hero's arrow. The words come
 * with the page (an address of this page's own, made in the browser) — nothing else is fetched.
 */
export function CaptionsTrack({ vtt, lang, label }: { vtt: string; lang: string; label: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const ref = useRef<HTMLTrackElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([raisedVtt(vtt)], { type: 'text/vtt' }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [vtt]);
  useEffect(() => {
    // a track added after the video: shown (the `default` choice is made when the video loads)
    if (src && ref.current?.track) ref.current.track.mode = 'showing';
  }, [src]);
  return src ? <track ref={ref} kind="captions" src={src} srcLang={lang} label={label} default /> : null;
}
