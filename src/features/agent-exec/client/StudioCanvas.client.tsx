'use client';

import { ExternalLink, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { PhoneFrame } from '@/components/app';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { usePreviewChannel } from '@/features/invitations/editor/preview/usePreviewChannel';
import { useUi } from '@/lib/i18n/client';
import { AGENT_CHANGED } from './events';

/**
 * The studio's invitation beside the chat (docs/chat-agent/ANALYSIS-3.md): the draft as a guest's phone
 * shows it. When the agent changes it (the chat's AGENT_CHANGED with 'draft'), the draft is read again
 * and the phone shows it at once; a new design brings that design's frame. It only shows: every change
 * is made in the chat (or in the editor, one tap away).
 */

const TEXTS = {
  he: {
    live: 'ההזמנה, כפי שהאורחים יראו אותה',
    updated: 'עודכן עכשיו',
    phone: 'תצוגה מקדימה של ההזמנה',
    editor: 'לעורך המלא',
  },
  en: {
    live: 'The invitation, as guests will see it',
    updated: 'Just updated',
    phone: 'Invitation preview',
    editor: 'Open the full editor',
  },
} as const;

function useFitScale(ref: RefObject<HTMLElement | null>, w: number, h: number): number {
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (!width || !height) return; // hidden (a phone on the chat): keep the last size
      setScale(Math.max(0.3, Math.min(1, (height - 96) / h, (width - 32) / w)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, w, h]);
  return scale;
}

/** One design's frame: a new design is a new frame (and a new channel to it). */
function Phone({
  doc,
  templateId,
  cinematic,
  scale,
  title,
}: {
  doc: InvitationDocument;
  templateId: string;
  cinematic: boolean;
  scale: number;
  title: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  usePreviewChannel(frame, { doc, locale: doc.defaultLocale, cinematic });
  return (
    <PhoneFrame
      src={`/app/preview-frame/${templateId}`}
      title={title}
      iframeRef={frame}
      scale={scale}
      // a mirror of the invitation: changes are made in the chat, so Tab stays in the chat
      tabIndex={-1}
    />
  );
}

export function StudioCanvas({
  invitationId,
  templateId,
  draft,
  cinematic,
}: {
  invitationId: string;
  templateId: string;
  draft: InvitationDocument;
  cinematic: boolean;
}) {
  const { locale } = useUi();
  const s = locale === 'he' ? TEXTS.he : TEXTS.en;
  const [state, setState] = useState({ doc: draft, templateId });
  const [updated, setUpdated] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const scale = useFitScale(box, 412, 866);

  useEffect(() => {
    let seq = 0;
    const onChanged = async (e: Event) => {
      const what = (e as CustomEvent<{ what?: unknown } | null>).detail?.what;
      if (!Array.isArray(what) || !what.includes('draft')) return;
      const mine = ++seq;
      const res = await fetch(`/api/invitations/${invitationId}`, { cache: 'no-store' }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as {
        ok?: boolean;
        draft?: InvitationDocument;
        templateId?: string;
      } | null;
      // an older answer arriving after a newer one changes nothing
      if (mine !== seq || !body?.ok || !body.draft || !body.templateId) return;
      setState({ doc: body.draft, templateId: body.templateId });
      setUpdated(true);
    };
    window.addEventListener(AGENT_CHANGED, onChanged);
    return () => window.removeEventListener(AGENT_CHANGED, onChanged);
  }, [invitationId]);
  useEffect(() => {
    if (!updated) return;
    const t = window.setTimeout(() => setUpdated(false), 2500);
    return () => window.clearTimeout(t);
  }, [updated, state]);

  return (
    <div
      ref={box}
      className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-canvas-editor bg-[radial-gradient(var(--color-line-strong)_1px,transparent_1px)] [background-size:16px_16px]"
      data-testid="studio-preview"
      data-template={state.templateId}
    >
      <span
        role="status"
        className="absolute top-3 z-10 flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-semibold text-muted shadow-sm"
      >
        {updated ? <Sparkles aria-hidden className="size-3.5 text-brand-strong" /> : null}
        {updated ? s.updated : s.live}
      </span>
      <Phone
        key={state.templateId}
        doc={state.doc}
        templateId={state.templateId}
        cinematic={cinematic}
        scale={scale}
        title={s.phone}
      />
      <Link
        href={`/app/invitations/${invitationId}/edit`}
        className="absolute bottom-3 z-10 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-[12.5px] font-semibold text-brand-deep shadow-sm hover:bg-subtle"
      >
        <ExternalLink aria-hidden className="icon-dir size-3.5" />
        {s.editor}
      </Link>
    </div>
  );
}
