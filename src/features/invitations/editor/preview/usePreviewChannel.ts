'use client';

import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { LabeledPin } from '@/features/review/model';
import type { InvitationDocument, Locale } from '../../contracts/types';
import {
  isEnvelope,
  PREVIEW_CHANNEL,
  type FrameToParent,
  type ParentToFrame,
  type PreviewCaret,
} from './protocol';

/**
 * Editor side of the preview iframe: posts the document (debounced, §9B.3-D: 150ms) once the frame is
 * ready and on every change, forwards clicks on editable nodes, and outlines the focused field's node.
 * The family's comment pins (features/review), when given, are drawn over it; a click on one comes back.
 */
export function usePreviewChannel(
  iframe: RefObject<HTMLIFrameElement | null>,
  {
    doc,
    locale,
    cinematic = true,
    onSelect,
    pins = null,
    onPin,
    debounceMs = 150,
    paused = false,
  }: {
    doc: InvitationDocument | null;
    locale: Locale;
    /** the event has the `cinematic` feature: the preview shows what its guests will see */
    cinematic?: boolean;
    /**
     * `trying`: the click was on a control of the page itself (protocol TRYING); `caret`: where in the
     * element's text the click was
     */
    onSelect?: (path: string, trying: boolean, caret?: PreviewCaret) => void;
    /** the review's comment pins to draw (null: none) and the layer's name */
    pins?: { pins: LabeledPin[]; label: string } | null;
    onPin?: (id: string) => void;
    debounceMs?: number;
    /**
     * The frame is out of view (a phone on the form tab): hold the document back while the host types
     * and send it once the frame shows again — a phone otherwise re-renders the whole invitation in a
     * hidden frame on every keystroke.
     */
    paused?: boolean;
  },
) {
  const ready = useRef(false);
  const latest = useRef({ doc, locale, cinematic, pins });
  latest.current = { doc, locale, cinematic, pins };
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onPinRef = useRef(onPin);
  onPinRef.current = onPin;

  const send = useCallback(
    (msg: ParentToFrame) => {
      const win = iframe.current?.contentWindow;
      if (win && ready.current) win.postMessage({ ...msg, channel: PREVIEW_CHANNEL }, window.location.origin);
    },
    [iframe],
  );

  // what the frame was last sent (a reveal sends the document first when it is newer)
  const sent = useRef<unknown[]>([]);
  const sendDoc = useCallback(() => {
    const { doc: d, locale: l, cinematic: c } = latest.current;
    if (!d) return;
    sent.current = [d, l, c];
    send({ type: 'doc', doc: d, locale: l, cinematic: c });
  }, [send]);

  const sendPins = useCallback(() => {
    const p = latest.current.pins;
    send({ type: 'pins', pins: p?.pins ?? [], label: p?.label ?? '' });
  }, [send]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== iframe.current?.contentWindow) return;
      if (!isEnvelope<FrameToParent>(e.data)) return;
      if (e.data.type === 'ready') {
        ready.current = true;
        sendDoc();
        sendPins();
      } else if (e.data.type === 'select') {
        const c = e.data.caret;
        const caret = c && typeof c.offset === 'number' && typeof c.text === 'string' ? c : undefined;
        onSelectRef.current?.(e.data.path, e.data.trying === true, caret);
      } else if (e.data.type === 'pin') {
        onPinRef.current?.(e.data.id);
      }
    };
    window.addEventListener('message', onMessage);
    // The frame may have announced itself before this listener existed (hydration is slower than a
    // cached frame): ask again, now and whenever the iframe (re)loads.
    const ping = () =>
      iframe.current?.contentWindow?.postMessage(
        { type: 'ping', channel: PREVIEW_CHANNEL },
        window.location.origin,
      );
    ping();
    const el = iframe.current;
    el?.addEventListener('load', ping);
    return () => {
      window.removeEventListener('message', onMessage);
      el?.removeEventListener('load', ping);
    };
  }, [iframe, sendDoc, sendPins]);

  // (a reloaded iframe announces itself again with 'ready' and gets the current document)
  // (paused: nothing until the frame shows again, then the document as it is by then)
  useEffect(() => {
    if (!ready.current || paused) return;
    const t = window.setTimeout(sendDoc, debounceMs);
    return () => window.clearTimeout(t);
  }, [doc, locale, cinematic, debounceMs, sendDoc, paused]);

  // the pins after the document they sit on
  useEffect(() => {
    if (!ready.current) return;
    const t = window.setTimeout(sendPins, debounceMs);
    return () => window.clearTimeout(t);
  }, [pins, debounceMs, sendPins]);

  return {
    highlight: useCallback(
      (path: string | null, label?: string) => send({ type: 'highlight', path, label }),
      [send],
    ),
    replay: useCallback(() => send({ type: 'replay' }), [send]),
    // a section just shown (an edit in words, a switch) is in the frame only once the document is:
    // the document goes first when its debounced send is still waiting
    reveal: useCallback(
      (path: string) => {
        const { doc: d, locale: l, cinematic: c } = latest.current;
        const [sd, sl, sc] = sent.current;
        if (d !== sd || l !== sl || c !== sc) sendDoc();
        send({ type: 'reveal', path });
      },
      [send, sendDoc],
    ),
    // the document as it is now first (its debounced send may still be waiting): the section plays
    // the motion just chosen
    play: useCallback(
      (path: string, ms: number) => {
        sendDoc();
        send({ type: 'play', path, ms });
      },
      [send, sendDoc],
    ),
    /** scroll the preview to a comment's pin (after the section's own reveal) */
    revealPin: useCallback(
      (id: string) => window.setTimeout(() => send({ type: 'revealPin', id }), debounceMs + 150),
      [send, debounceMs],
    ),
  };
}
