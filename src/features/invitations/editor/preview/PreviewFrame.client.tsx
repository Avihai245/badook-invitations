'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LabeledPin, Pin } from '@/features/review/model';
import { PIN_CSS, PinLayer, placeOf } from '@/features/review/ui/PinLayer';
import {
  LOCALES,
  dirOf,
  type InvitationDocument,
  type Locale,
  type TemplateManifest,
} from '../../contracts/types';
import { fontFaceCss, pageFontFaces } from '../../fonts';
import type { AssetBases } from '../../renderer/assets';
import { buildRenderContext } from '../../renderer/context';
import { InvitationBody } from '../../renderer/InvitationBody';
import { motionOff, resolveFontPair, themedDoc, themeMode, themeVars } from '../../renderer/theme';
import {
  caretAt,
  closestRenderedPath,
  isEnvelope,
  PREVIEW_CHANNEL,
  TRYING,
  type FrameToParent,
  type ParentToFrame,
} from './protocol';

/**
 * Inside the editor's phone iframe (/app/preview-frame/<template>): renders the same InvitationBody
 * as the public page, from the document the parent posts (§9B.3-D preview wiring). Clicking an element
 * with data-edit-path selects it in the editor; a focused field outlines its node here.
 */
export function PreviewFrame({
  template,
  brand,
  bases,
  publicBaseUrl,
  standalone = null,
}: {
  template: TemplateManifest;
  brand: string;
  bases: AssetBases;
  publicBaseUrl: string;
  /**
   * "Open in a new tab": a saved draft (or published version) rendered full-page like the public
   * invitation — cover included, the language switch as links — instead of waiting for the editor.
   */
  standalone?: {
    doc: InvitationDocument;
    locale: Locale;
    langHrefs: Partial<Record<Locale, string>> | null;
    cinematic?: boolean;
  } | null;
}) {
  const [state, setState] = useState<{
    doc: InvitationDocument;
    locale: Locale;
    cinematic?: boolean;
  } | null>(standalone);
  const [replay, setReplay] = useState(0);
  // a section's motion played as guests see it: the live page for a moment (`top`: where it starts)
  const [play, setPlay] = useState<{ n: number; top: number; hero: boolean; ms: number } | null>(null);
  const plays = useRef(0);
  // the page shown is the live one (a play or the opening running) — read by the message handler
  const liveNow = useRef(false);
  const highlight = useRef<{ path: string | null; label?: string }>({ path: null });
  // the family's comment pins (features/review), drawn over the editor's rendering
  const [pins, setPins] = useState<{ pins: LabeledPin[]; label: string }>({ pins: [], label: '' });
  const docRef = useRef<InvitationDocument | null>(null);
  docRef.current = state?.doc ?? null;
  // A document that has arrived but isn't on the page yet, and the play that came right behind it
  // (the editor sends the two together): the play waits for that render, or it would measure — and
  // look for its section on — the page as it was.
  const rendering = useRef(false);
  const afterRender = useRef<(() => void) | null>(null);
  useEffect(() => {
    rendering.current = false;
    const run = afterRender.current;
    afterRender.current = null;
    run?.();
  }, [state]);
  const pinsRef = useRef(pins.pins);
  pinsRef.current = pins.pins;

  const post = useCallback((msg: FrameToParent) => {
    window.parent.postMessage({ ...msg, channel: PREVIEW_CHANNEL }, window.location.origin);
  }, []);

  const applyHighlight = useCallback((scroll: boolean) => {
    document.querySelectorAll('.edit-highlight').forEach((el) => el.classList.remove('edit-highlight'));
    document.querySelector('.edit-chip')?.remove();
    const { path, label } = highlight.current;
    if (!path) return;
    const found = closestRenderedPath(
      path,
      (p) => !!document.querySelector(`[data-edit-path="${CSS.escape(p)}"]`),
    );
    const el = found ? document.querySelector<HTMLElement>(`[data-edit-path="${CSS.escape(found)}"]`) : null;
    if (!el) return;
    el.classList.add('edit-highlight');
    if (label) {
      // an overlay chip at the node's start corner (physical coordinates: it tracks a box on screen)
      const rect = el.getBoundingClientRect();
      const chip = document.createElement('div');
      chip.className = 'edit-chip';
      chip.textContent = label;
      document.body.appendChild(chip);
      const rtl = getComputedStyle(el).direction === 'rtl';
      const left = rtl ? rect.right - chip.offsetWidth : rect.left;
      chip.style.top = `${Math.max(0, rect.top + window.scrollY - chip.offsetHeight - 6)}px`;
      chip.style.left = `${Math.min(Math.max(4, left + window.scrollX), window.innerWidth - chip.offsetWidth - 4)}px`;
    }
    if (scroll) {
      const r = el.getBoundingClientRect();
      if (r.top < 40 || r.bottom > window.innerHeight - 40)
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, []);

  // messages from the editor
  useEffect(() => {
    if (standalone) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      if (!isEnvelope<ParentToFrame>(e.data)) return;
      const msg = e.data;
      if (msg.type === 'ping') post({ type: 'ready' });
      else if (msg.type === 'reveal') {
        const reveal = () => {
          const found = closestRenderedPath(
            msg.path,
            (p) => !!document.querySelector(`[data-edit-path="${CSS.escape(p)}"]`),
          );
          const el = found
            ? document.querySelector<HTMLElement>(`[data-edit-path="${CSS.escape(found)}"]`)
            : null;
          const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          el?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
        };
        // like a play: a section just added (or a phone's preview shown again) is on the page only once
        // the document sent with it is (a play waiting there places the page itself)
        if (rendering.current) afterRender.current ??= reveal;
        else reveal();
      } else if (msg.type === 'doc') {
        rendering.current = true;
        setState({ doc: msg.doc, locale: msg.locale, cinematic: msg.cinematic ?? true });
      } else if (msg.type === 'pins') setPins({ pins: msg.pins, label: msg.label });
      else if (msg.type === 'revealPin') {
        const doc = docRef.current;
        const pin = pinsRef.current.find((p) => p.id === msg.id);
        const index = doc && pin ? doc.sections.findIndex((s) => s.id === pin.sectionId && s.enabled) : -1;
        const at = pin && index >= 0 ? placeOf(index, pin.x, pin.y) : null;
        const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (at)
          window.scrollTo({
            top: Math.max(0, at.top - window.innerHeight / 3),
            behavior: reduce ? 'auto' : 'smooth',
          });
      } else if (msg.type === 'highlight') {
        highlight.current = { path: msg.path, label: msg.label };
        applyHighlight(true);
      } else if (msg.type === 'replay') {
        delete document.documentElement.dataset.opened;
        delete document.documentElement.dataset.coverSkipped;
        window.scrollTo(0, 0);
        setPlay(null);
        setReplay((n) => n + 1);
      } else if (msg.type === 'play') {
        const start = () => {
          // where the section is on the editing page (the live page lays out the same): it scrolls in
          // from below there
          const el = document.querySelector<HTMLElement>(`[data-edit-path="${CSS.escape(msg.path)}"]`);
          const top = el ? el.getBoundingClientRect().top + window.scrollY : 0;
          setReplay(0);
          setPlay({
            n: ++plays.current,
            top,
            hero: msg.path === 'sections.0',
            ms: Math.min(9000, Math.max(1500, msg.ms)),
          });
        };
        // a play (or the opening) still running shows the live page, which has no editing marks to
        // find the section by: back to the editing page first, then measure there
        const begin = () => {
          if (liveNow.current) {
            setReplay(0);
            setPlay(null);
            requestAnimationFrame(() => requestAnimationFrame(start));
          } else start();
        };
        if (rendering.current) afterRender.current = begin;
        else begin();
      }
    };
    window.addEventListener('message', onMessage);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [post, applyHighlight, standalone]);

  // replay: live mode with the cover until the opening has played
  useEffect(() => {
    if (!replay) return;
    let t = 0;
    const onOpen = () => {
      t = window.setTimeout(() => setReplay(0), 3000);
    };
    window.addEventListener('invitation:open', onOpen);
    return () => {
      window.removeEventListener('invitation:open', onOpen);
      window.clearTimeout(t);
    };
  }, [replay]);

  // play: the live page, the section scrolled in from below (the hero: from the top), then back
  useEffect(() => {
    if (!play) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;
    if (play.hero) window.scrollTo({ top: 0, behavior: 'instant' });
    else {
      window.scrollTo({ top: Math.max(0, play.top - window.innerHeight * 0.92), behavior: 'instant' });
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() =>
          window.scrollTo({
            top: Math.max(0, play.top - window.innerHeight * 0.1),
            behavior: reduce ? 'instant' : 'smooth',
          }),
        );
      });
    }
    const t = window.setTimeout(() => setPlay(null), play.ms);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [play]);

  // click an editable node → select it in the editor (links and buttons don't navigate or submit)
  useEffect(() => {
    if (standalone) return;
    const onClick = (e: MouseEvent) => {
      if (replay || play) return;
      const target = e.target as Element | null;
      if (target?.closest('a[href], button[type="submit"], form button:not([type])')) e.preventDefault();
      const node = target?.closest('[data-edit-path]');
      const path = node?.getAttribute('data-edit-path');
      // a control the page itself answers — a reply-form choice, a field, a question that opens — is
      // being tried, not picked for editing: a phone stays on the page instead of flipping to the form
      const trying = !!target?.closest(TRYING);
      // on its text: the form's box puts the caret where the click was, as in any text box
      const caret = node && !trying ? caretAt(node, e.clientX, e.clientY) : null;
      if (path)
        post({ type: 'select', path, ...(trying ? { trying: true } : {}), ...(caret ? { caret } : {}) });
    };
    const onSubmit = (e: Event) => e.preventDefault();
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
    };
  }, [post, replay, play, standalone]);

  const pinIndex = useCallback(
    (sectionId: string) => state?.doc.sections.findIndex((s) => s.id === sectionId && s.enabled) ?? -1,
    [state?.doc],
  );
  const pinLabel = useCallback((p: Pin) => (p as LabeledPin).label ?? '', []);

  const live = replay > 0 || play !== null;
  liveNow.current = live;
  const ctx = useMemo(
    () =>
      state
        ? buildRenderContext(state.doc, template, state.locale, {
            mode: live ? 'live' : 'editor',
            brand,
            bases,
            publicBaseUrl,
            cinematic: state.cinematic ?? true,
          })
        : null,
    [state, template, live, brand, bases, publicBaseUrl],
  );

  // <html> carries lang/dir/theme exactly like the public page's root layout
  useLayoutEffect(() => {
    if (!state || standalone) return;
    const root = document.documentElement;
    root.lang = state.locale;
    root.dir = dirOf(state.locale);
    root.dataset.theme = themeMode(template, state.doc);
    root.dataset.template = template.id;
    if (!replay) root.dataset.opened = '1';
    root.classList.remove('no-js');
    // the host's type scale, spacing and motion need the event's `cinematic` feature
    const themed = themedDoc(state.doc, state.cinematic ?? true);
    if (motionOff(themed)) root.dataset.motion = 'none';
    else delete root.dataset.motion;
    const vars = themeVars(template, themed, state.locale) as Record<string, string>;
    // a variable this document no longer sets goes (a token back at 1 is emitted as nothing at all)
    for (let i = root.style.length - 1; i >= 0; i--) {
      const name = root.style.item(i);
      if (name.startsWith('--') && !(name in vars)) root.style.removeProperty(name);
    }
    for (const [key, value] of Object.entries(vars)) {
      if (key.startsWith('--')) root.style.setProperty(key, String(value));
    }
    applyHighlight(false);
  }, [state, template, replay, play, applyHighlight, standalone]);

  if (standalone)
    return (
      <>
        <LibraryFonts template={template} doc={standalone.doc} />
        <StandalonePreview
          {...standalone}
          template={template}
          brand={brand}
          bases={bases}
          publicBaseUrl={publicBaseUrl}
        />
      </>
    );
  if (!ctx || !state) return null;
  return (
    <>
      <LibraryFonts template={template} doc={state.doc} />
      <InvitationBody
        key={play ? `play-${play.n}` : replay}
        ctx={ctx}
        showCover={replay > 0 && !play}
        langHrefs={null}
      />
      {pins.pins.length && !live ? (
        <>
          <style dangerouslySetInnerHTML={{ __html: PIN_CSS }} />
          <PinLayer
            pins={pins.pins}
            indexOf={pinIndex}
            onPin={(id) => post({ type: 'pin', id })}
            label={pins.label}
            pinLabel={pinLabel}
          />
        </>
      ) : null}
    </>
  );
}

/**
 * The frame's layout declares the faces of the template's own pairs; a pair from the font library
 * brings its own.
 */
function LibraryFonts({ template, doc }: { template: TemplateManifest; doc: InvitationDocument }) {
  const pair = resolveFontPair(template, doc);
  const css = useMemo(
    () => (template.fontPairs.includes(pair) ? '' : fontFaceCss(pageFontFaces(template, pair.id, LOCALES))),
    [template, pair],
  );
  return css ? <style dangerouslySetInnerHTML={{ __html: css }} /> : null;
}

function StandalonePreview({
  doc,
  locale,
  langHrefs,
  cinematic = true,
  template,
  brand,
  bases,
  publicBaseUrl,
}: {
  doc: InvitationDocument;
  locale: Locale;
  langHrefs: Partial<Record<Locale, string>> | null;
  cinematic?: boolean;
  template: TemplateManifest;
  brand: string;
  bases: AssetBases;
  publicBaseUrl: string;
}) {
  const ctx = useMemo(
    () => buildRenderContext(doc, template, locale, { mode: 'live', brand, bases, publicBaseUrl, cinematic }),
    [doc, template, locale, brand, bases, publicBaseUrl, cinematic],
  );
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.lang = locale;
    root.dir = dirOf(locale);
    root.dataset.theme = themeMode(template, doc);
    delete root.dataset.opened;
    root.classList.remove('no-js');
    const themed = themedDoc(doc, cinematic);
    if (motionOff(themed)) root.dataset.motion = 'none';
    else delete root.dataset.motion;
    const vars = themeVars(template, themed, locale) as Record<string, string>;
    for (let i = root.style.length - 1; i >= 0; i--) {
      const name = root.style.item(i);
      if (name.startsWith('--') && !(name in vars)) root.style.removeProperty(name);
    }
    for (const [key, value] of Object.entries(vars)) {
      if (key.startsWith('--')) root.style.setProperty(key, String(value));
    }
  }, [doc, template, locale, cinematic]);
  return <InvitationBody ctx={ctx} showCover langHrefs={langHrefs} />;
}
