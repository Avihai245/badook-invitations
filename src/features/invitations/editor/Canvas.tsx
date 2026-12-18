'use client';

import { ExternalLink, Eye, LoaderCircle, Play } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button, Hint, PhoneFrame, cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { useEditor } from './state/EditorProvider';

export type Device = 'mobile' | 'desktop';

const DESKTOP = { width: 1280, height: 800, bar: 28 } as const;

/** Scale that fits a w×h frame into the canvas (§9B.3-D: min(1, (canvasHeight − 120) / 844)). */
function useFitScale(ref: RefObject<HTMLElement | null>, w: number, h: number): number {
  const [scale, setScale] = useState(0.72);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setScale(Math.max(0.25, Math.min(1, (height - 120) / h, (width - 48) / w)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, w, h]);
  return scale;
}

/** The site's floating accessibility button (features/site/AccessibilityMenu.client.tsx). */
const A11Y_BUTTON = '.a11y-launcher';

/**
 * Room for the floating accessibility button beside the computer preview. The button floats at the
 * window's left edge, halfway down, and the canvas reaches that edge when the editor is right-to-left
 * (Hebrew): the 1280px frame, scaled to the canvas's width, lay under it. On the side the button is on,
 * this is how far it reaches into the canvas plus 8px of air, less the 24px every frame keeps from the
 * canvas's edges anyway (useFitScale) — 0 when it floats elsewhere (over the rail, left-to-right).
 */
function useA11yRoom(ref: RefObject<HTMLElement | null>): { left: number; right: number } {
  const [room, setRoom] = useState({ left: 0, right: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const box = el.getBoundingClientRect();
      const button = document.querySelector(A11Y_BUTTON)?.getBoundingClientRect();
      let left = 0;
      let right = 0;
      if (button?.width && button.bottom > box.top && button.top < box.bottom) {
        if (button.left + button.width / 2 < box.left + box.width / 2)
          left = Math.max(0, Math.round(button.right + 8 - box.left - 24));
        else right = Math.max(0, Math.round(box.right - (button.left - 8) - 24));
      }
      setRoom((r) => (r.left === left && r.right === right ? r : { left, right }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return room;
}

/**
 * Whether the preview frame's page has loaded. On a slow line the frame stays a blank white page for
 * seconds after the editor is ready; until its page has loaded a small "loading" note sits over it. The
 * frame is re-made when the device changes. A page that loaded before this effect ran (before
 * hydration) counts as loaded; never stuck: after 20 seconds the note goes anyway.
 */
function useFrameLoaded(frame: RefObject<HTMLIFrameElement | null>, device: Device): boolean {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setLoaded(false);
    const f = frame.current;
    if (!f) return;
    const done = () => setLoaded(true);
    let doc: Document | null = null;
    try {
      doc = f.contentDocument;
    } catch {
      doc = null;
    }
    if (doc && doc.readyState === 'complete' && doc.URL !== 'about:blank') done();
    f.addEventListener('load', done);
    const timer = window.setTimeout(done, 20_000);
    return () => {
      f.removeEventListener('load', done);
      window.clearTimeout(timer);
    };
  }, [frame, device]);
  return loaded;
}

/** The live preview (§9B.3-D canvas): dot grid, "live" chip, the phone (or a desktop browser) iframe. */
export function Canvas({
  device,
  frame,
  onReplay,
  onOpenTab,
  className,
}: {
  device: Device;
  frame: RefObject<HTMLIFrameElement | null>;
  onReplay: () => void;
  /** full-page preview of the saved draft in a new tab */
  onOpenTab: () => void;
  className?: string;
}) {
  const { template } = useEditor();
  const { t } = useUi();
  const c = t.editor.canvas;
  const box = useRef<HTMLDivElement>(null);
  const phoneScale = useFitScale(box, 412, 866);
  const desktopScale = useFitScale(box, DESKTOP.width, DESKTOP.height + DESKTOP.bar);
  // the computer preview (and its buttons below) keeps clear of the floating accessibility button: the
  // canvas's padding narrows the box the frame is fitted and centred in
  const a11yRoom = useA11yRoom(box);
  const src = `/app/preview-frame/${template.id}`;
  const loaded = useFrameLoaded(frame, device);
  return (
    <div
      ref={box}
      style={device === 'desktop' ? { paddingLeft: a11yRoom.left, paddingRight: a11yRoom.right } : undefined}
      className={cn(
        'relative flex flex-col items-center justify-center gap-3.5 overflow-hidden bg-canvas-editor bg-[radial-gradient(#D6D3D1_1px,transparent_1px)] [background-size:16px_16px]',
        className,
      )}
    >
      <span className="absolute start-4 top-4 z-10 flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] text-muted shadow-sm">
        <Eye aria-hidden size={14} strokeWidth={1.75} />
        <span>
          {c.live} ·{' '}
          <span dir="ltr">{device === 'mobile' ? '390×844' : `${DESKTOP.width}×${DESKTOP.height}`}</span>
        </span>
      </span>
      {device === 'mobile' ? (
        <PhoneFrame src={src} title={c.frameTitle} iframeRef={frame} scale={phoneScale} />
      ) : (
        <div
          className="shrink-0 overflow-hidden rounded-[12px] border border-line bg-surface shadow-lg"
          style={{
            width: DESKTOP.width,
            height: DESKTOP.height + DESKTOP.bar,
            transform: `scale(${desktopScale})`,
            transformOrigin: 'center',
            marginBlock: (-(DESKTOP.height + DESKTOP.bar) * (1 - desktopScale)) / 2,
            marginInline: (-DESKTOP.width * (1 - desktopScale)) / 2,
          }}
        >
          <div
            aria-hidden
            className="flex h-7 items-center gap-1.5 border-b border-line bg-subtle px-3"
            dir="ltr"
          >
            <span className="size-2.5 rounded-full bg-[#F87171]" />
            <span className="size-2.5 rounded-full bg-[#FBBF24]" />
            <span className="size-2.5 rounded-full bg-[#34D399]" />
          </div>
          <iframe
            ref={frame}
            src={src}
            title={c.frameTitle}
            className="block border-0 bg-white"
            style={{ width: DESKTOP.width, height: DESKTOP.height }}
          />
        </div>
      )}
      {!loaded && (
        <span
          role="status"
          data-testid="preview-loading"
          className="pointer-events-none absolute start-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] text-muted shadow-sm rtl:translate-x-1/2"
        >
          <LoaderCircle aria-hidden size={16} className="animate-spin motion-reduce:animate-none" />
          {c.loading}
        </span>
      )}
      <div className="flex gap-2">
        <Hint text={c.replayHint}>
          <Button variant="secondary" size="sm" icon={<Play />} onClick={onReplay}>
            {c.replay}
          </Button>
        </Hint>
        <Hint text={c.openTabHint}>
          <Button variant="ghost" size="sm" icon={<ExternalLink className="icon-dir" />} onClick={onOpenTab}>
            {c.openTab}
          </Button>
        </Hint>
      </div>
    </div>
  );
}
