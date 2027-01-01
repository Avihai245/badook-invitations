'use client';

import { CloudOff, Eye, Palette, PenLine, Send } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dialog, TOAST_BOTTOM, cn, useMedia, useToast } from '@/components/app';
import { ReviewDrawer } from '@/features/review/ui/host/ReviewDrawer';
import { useReview } from '@/features/review/ui/host/ReviewProvider';
import { useUi } from '@/lib/i18n/client';
import type { InvitationDocument } from '../contracts/types';
import { loginUrl } from '../app/api';
import { fontFaceCss, templateFontFamilies } from '../fonts';
import { AiUpsellDialog } from '@/features/billing/AiUpsell.client';
import { hostsLine } from '@/features/invitations/lib/text';
import type { EditResult } from '../assist/edits';
import { AssistBar } from './AssistBar';
import { AssistDialog } from './AssistDialog';
import { Canvas, type Device } from './Canvas';
import { OPEN_ASSIST_EVENT, OPEN_PUBLISH_EVENT } from './events';
import { PreviewControlsProvider } from './fields/fields';
import { EDITOR_FORM_ID } from './form-focus';
import { FormPanel } from './FormPanel';
import { takeJustMade } from './just-made';
import { usePreviewChannel } from './preview/usePreviewChannel';
import { PublishDialog } from './PublishDialog';
import { Rail } from './Rail';
import { SectionsSheet } from './SectionsSheet';
import { useEditor } from './state/EditorProvider';
import { FlushContext } from './state/flush';
import { useAutosave } from './state/useAutosave';
import { Topbar } from './Topbar';
import { useTranslationsFlush } from './translations';
import { VersionsDrawer } from './VersionsDrawer';

type MobileView = 'edit' | 'preview';

/**
 * The editor (§7.3, §9B.3-D): desktop 280 | 400 | canvas (the rail collapses to 64px icons between
 * 1024 and 1279px); below 1024 a full-width form with a bottom tab bar and the section list in a
 * bottom sheet.
 */
export function EditorShell({
  initialDoc,
  initialUpdatedAt,
}: {
  initialDoc: InvitationDocument;
  initialUpdatedAt: string;
}) {
  const editor = useEditor();
  const { doc, locale, meta, setMeta, select, undo, redo, replace, apply, setRailTab } = editor;
  const { t, fmt, plural, locale: ui } = useUi();
  const e = t.editor;
  const router = useRouter();
  const { toast, dismiss } = useToast();

  const autosave = useAutosave({
    id: meta.id,
    doc,
    initialDoc,
    initialUpdatedAt,
    onSaved: () => {
      if (meta.status === 'published' && !meta.unpublishedChanges) setMeta({ unpublishedChanges: true });
    },
    onUnauthorized: () => router.push(loginUrl()),
  });
  useTranslationsFlush(autosave.flush);

  // The editor fills the screen and scrolls inside its panels: a drag past the top of one must not
  // become the browser's pull-to-refresh, which reloads the page under the host's hands.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = 'none';
    return () => {
      root.style.overscrollBehaviorY = before;
    };
  }, []);

  // The draft this screen was opened with may be behind the server's: the browser's Back brings the
  // editor back with the props of its first load, and a tab left open doesn't know what another
  // device saved. Catch up on arrival and whenever the page comes back into view.
  const { sync } = autosave;
  const replaceRef = useRef(replace);
  replaceRef.current = replace;
  useEffect(() => {
    let last = 0;
    const catchUp = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 15_000) return;
      last = Date.now();
      const newer = await sync();
      if (newer) replaceRef.current(newer, true);
    };
    void catchUp();
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('pageshow', catchUp);
    return () => {
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('pageshow', catchUp);
    };
  }, [sync]);

  const review = useReview();
  const frame = useRef<HTMLIFrameElement>(null);
  // Below 1024px the form and the preview take turns (and the rail lives in the bottom sheet).
  const desktop = useMedia('(min-width: 1024px)', true);
  const [mobileView, setMobileView] = useState<MobileView>('edit');
  // just made, on a phone: the invitation first (just-made.ts), and how to change it
  useEffect(() => {
    if (!takeJustMade(meta.id) || window.matchMedia('(min-width: 1024px)').matches) return;
    setMobileView('preview');
    toast({
      id: 'just-made',
      title: e.justMade.title,
      description: e.justMade.body,
      variant: 'success',
      duration: 9_000,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the editor opens
  }, []);
  // While the tab bar shows (below 1024px), toasts sit above it: a failed save's stays until the save
  // goes through, and would cover the tabs all that time.
  useEffect(() => {
    if (desktop) return;
    const root = document.documentElement;
    root.style.setProperty(TOAST_BOTTOM, TAB_BAR_HEIGHT);
    return () => {
      root.style.removeProperty(TOAST_BOTTOM);
    };
  }, [desktop]);
  // The drawers (versions, comments) open from the top bar, not from a trigger of their own: closing
  // one gives the focus back to the button it came from (a pin's: the preview it was in).
  const drawerOpener = useRef<HTMLElement | null>(null);
  const channel = usePreviewChannel(frame, {
    doc: editor.guestDoc,
    locale,
    cinematic: editor.features.cinematic ?? true,
    // the family's comments as numbered pins; a click on one opens it in the comments drawer
    pins: review?.previewPins ?? null,
    onPin: (id) => {
      drawerOpener.current = frame.current;
      review?.openDrawer(id);
    },
    paused: !desktop && mobileView !== 'preview',
    onSelect: (path, trying, caret) => {
      const m = /^sections\.(\d+)/.exec(path);
      const section = m ? doc.sections[Number(m[1])] : undefined;
      if (section) {
        fromFrame.current = true;
        // trying the page (a reply-form choice, a field): its section is the one in hand, and no
        // field of the editor's form takes the keyboard from the one being typed in
        select({ kind: 'section', id: section.id }, trying ? undefined : path, caret);
      }
      // a phone shows one of the two: it stays on the page while the host is trying it
      if (!trying) setMobileView('edit');
    },
  });
  const { highlight, replay, play: playSection } = channel;
  const controls = useMemo(
    () => ({
      highlight,
      // the opening, played again; on a phone the editor shows the preview for it, as for a section
      replay: () => {
        // (the opening plays from the top: not the section chosen while the preview was hidden)
        revealLater.current = false;
        setMobileView('preview');
        replay();
      },
      // a section's motion, played in the phone; on a phone the editor shows the preview for it
      play: (path: string, ms: number, options?: { show?: boolean }) => {
        if (options?.show !== false) {
          revealLater.current = false;
          setMobileView('preview');
        }
        playSection(path, ms);
      },
    }),
    [highlight, replay, playSection],
  );

  // Selecting a section scrolls the preview to it (not when the frame itself asked for it: it's in view).
  // A phone on the form has the preview hidden, where nothing scrolls: the section chosen (or just
  // added) there is shown when the host switches to the preview.
  const fromFrame = useRef(false);
  const revealLater = useRef(false);
  const previewShown = desktop || mobileView === 'preview';
  const selectedIndex =
    editor.selection.kind === 'section'
      ? doc.sections.findIndex((s) => s.id === (editor.selection as { id: string }).id)
      : -1;
  useEffect(() => {
    if (fromFrame.current) {
      fromFrame.current = false;
      revealLater.current = false;
      return;
    }
    revealLater.current = !previewShown && selectedIndex >= 0;
    if (previewShown && selectedIndex >= 0) channel.reveal(`sections.${selectedIndex}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on selection changes only
  }, [editor.selection]);
  useEffect(() => {
    if (!previewShown || !revealLater.current) return;
    revealLater.current = false;
    if (selectedIndex >= 0) channel.reveal(`sections.${selectedIndex}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when the preview comes into view
  }, [previewShown]);

  const [device, setDevice] = useState<Device>('mobile');
  const [sheet, setSheet] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [versions, setVersions] = useState(false);
  const [assisting, setAssisting] = useState(false);
  // what the host wrote there: closing the dialog doesn't lose it, approving clears it
  const [asked, setAsked] = useState('');
  const canAssist = !!editor.features.assist;

  // "write what to change": the one line that opens it (AssistBar)
  useEffect(() => {
    if (!canAssist) return;
    const open = () => setAssisting(true);
    window.addEventListener(OPEN_ASSIST_EVENT, open);
    return () => window.removeEventListener(OPEN_ASSIST_EVENT, open);
  }, [canAssist]);

  // the document as it is now, for the "undo" of a toast that outlives the render it was made in
  const docNow = useRef(doc);
  docNow.current = doc;
  const assisted = useRef<InvitationDocument | null>(null);
  useEffect(() => {
    // the first document after the approved changes is theirs
    if (assisted.current === PENDING) assisted.current = doc;
  }, [doc]);
  const onAssisted = (result: EditResult, where: string[]) => {
    setAssisting(false);
    setAsked('');
    assisted.current = PENDING;
    // the first part that changed, in the form and on the page (a phone: the page)
    if (result.focus) select({ kind: 'section', id: result.focus });
    setMobileView('preview');
    toast({
      id: 'assist',
      title: plural(e.assist.done, result.done),
      description: where.length
        ? fmt(e.assist.doneIn, {
            list: new Intl.ListFormat(ui === 'he' ? 'he' : 'en', { type: 'conjunction' }).format(where),
          })
        : undefined,
      variant: 'success',
      duration: 8_000,
      action: {
        label: e.assist.undo,
        altText: e.undo,
        onClick: () => {
          // only while these changes are the last thing that happened to the document
          if (assisted.current === docNow.current) undo();
          else toast({ title: e.assist.undoLater });
        },
      },
    });
  };

  // e.g. the share panel's "publish" button
  useEffect(() => {
    const open = () => setPublishing(true);
    window.addEventListener(OPEN_PUBLISH_EVENT, open);
    return () => window.removeEventListener(OPEN_PUBLISH_EVENT, open);
  }, []);

  // `?publish=1` (the list's and the workspace's "publish" buttons): open with the publish window, once
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('publish') !== '1') return;
    setPublishing(true);
    url.searchParams.delete('publish');
    // null, not window.history.state: Next's patched history takes its own state for an internal call and
    // keeps the old address, so a refresh would bring ?publish=1 back and the window with it (dfcdd24)
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  // Undo/redo from the keyboard (the document history, also inside text fields).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.metaKey || ev.ctrlKey) || ev.altKey) return;
      const k = ev.key.toLowerCase();
      if (k === 'z' && !ev.shiftKey) {
        ev.preventDefault();
        undo();
      } else if ((k === 'z' && ev.shiftKey) || k === 'y') {
        ev.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  // A failed save stays on screen with "retry" until the next save goes through (§9B.3-H).
  useEffect(() => {
    if (autosave.status === 'failed' || autosave.status === 'invalid')
      toast({
        id: 'autosave',
        title:
          autosave.refused === 'feature_off'
            ? e.cine.featureOff
            : autosave.status === 'invalid'
              ? e.save.invalid
              : e.save.failed,
        variant: 'danger',
        duration: Infinity,
        action: { label: t.common.retry, altText: t.common.retry, onClick: () => void autosave.flush() },
      });
    else if (autosave.status === 'saved') dismiss('autosave');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to status changes only
  }, [autosave.status]);

  /** Opens the saved draft full-page; waits for pending changes to reach the server first. */
  const openPreview = () => {
    const url = `/app/preview-frame/${editor.template.id}?${new URLSearchParams({ invitation: meta.id, lang: locale })}`;
    const win = window.open('about:blank', '_blank');
    void autosave.flush().then(() => {
      if (win) win.location.href = url;
      else window.open(url, '_blank');
    });
  };

  const conflict = autosave.conflict;

  // another design than the page was opened with (a concept, a restored version): its font faces for
  // the font pair cards (the page declared the first design's)
  const designFonts = useMemo(
    () =>
      editor.template.id === initialDoc.templateId ? '' : fontFaceCss(templateFontFamilies(editor.template)),
    [editor.template, initialDoc.templateId],
  );

  return (
    <FlushContext.Provider value={autosave.flush}>
      <PreviewControlsProvider value={controls}>
        {designFonts ? <style dangerouslySetInnerHTML={{ __html: designFonts }} /> : null}
        <div className="flex h-dvh flex-col bg-canvas">
          {/* the keyboard's way past the top bar and the rail, straight to the form (its main landmark) */}
          <a
            href={`#${EDITOR_FORM_ID}`}
            className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-3 focus:z-50 focus:rounded-btn focus:bg-surface focus:px-3 focus:py-2 focus:shadow-md"
          >
            {t.shell.skipToContent}
          </a>
          <Topbar
            status={autosave.status}
            device={device}
            onDevice={setDevice}
            onPublish={() => setPublishing(true)}
            onVersions={(opener) => {
              drawerOpener.current = opener;
              setVersions(true);
            }}
            onPreview={openPreview}
            onComments={
              review?.access
                ? (opener) => {
                    drawerOpener.current = opener;
                    review.openDrawer();
                  }
                : undefined
            }
          />
          {canAssist && !desktop ? (
            // a phone: over the form and the page alike (a wide screen has it at the top of the form)
            <div className="border-b border-line bg-surface px-3 py-2">
              <AssistBar />
            </div>
          ) : null}
          {autosave.status === 'offline' ? (
            <div
              role="status"
              className="flex items-center justify-center gap-2 bg-warning-bg px-4 py-2 text-[13px] text-warning"
            >
              <CloudOff aria-hidden size={16} strokeWidth={1.75} />
              {e.save.offline}
            </div>
          ) : null}

          <div className="grid min-h-0 flex-1 max-lg:pb-14 lg:grid-cols-[64px_360px_minmax(0,1fr)] xl:grid-cols-[280px_400px_minmax(0,1fr)]">
            <div className="hidden min-h-0 border-e border-line lg:flex lg:flex-col [&_aside]:flex-1">
              {/* not on a phone: a hidden copy would re-render with every keystroke */}
              {desktop ? <Rail /> : null}
            </div>
            <FormPanel
              className={cn(
                // max-lg:pb-20: the last row scrolls clear of the assistant's button above the tab bar
                'min-h-0 overflow-auto overscroll-contain border-line bg-canvas p-5 max-lg:pb-20 lg:border-e',
                mobileView !== 'edit' && 'max-lg:hidden',
              )}
            />
            <Canvas
              device={device}
              frame={frame}
              onReplay={channel.replay}
              onOpenTab={openPreview}
              className={cn('min-h-0', mobileView !== 'preview' && 'max-lg:hidden')}
            />
          </div>

          <MobileTabs
            view={mobileView}
            changes={meta.status === 'published' && meta.unpublishedChanges}
            onEdit={() => {
              setMobileView('edit');
              setRailTab('sections');
              setSheet(true);
            }}
            onPreview={() => setMobileView('preview')}
            onDesign={() => {
              setRailTab('design');
              setSheet(true);
            }}
            onPublish={() => setPublishing(true)}
          />
          <SectionsSheet
            open={sheet}
            onOpenChange={setSheet}
            onNavigate={() => {
              setSheet(false);
              setMobileView('edit');
            }}
          />

          {publishing ? (
            <PublishDialog
              onClose={() => setPublishing(false)}
              // a row of its list goes to the field: a phone on the preview shows the form for it
              onJump={() => setMobileView('edit')}
              flush={autosave.flush}
              onPublished={autosave.touched}
            />
          ) : null}
          {assisting && editor.features.assistLocked ? (
            <AiUpsellDialog
              tool="edit"
              newTab
              onClose={() => setAssisting(false)}
              event={{ name: hostsLine(doc.hosts, locale), date: doc.event.date }}
            />
          ) : assisting ? (
            <AssistDialog
              text={asked}
              onText={setAsked}
              onApplied={onAssisted}
              onClose={() => setAssisting(false)}
            />
          ) : null}
          {versions ? (
            <VersionsDrawer
              onClose={() => setVersions(false)}
              returnFocus={drawerOpener}
              flush={autosave.flush}
              onRestored={(draft, updatedAt) => {
                autosave.rebase(draft, updatedAt);
                apply(() => draft, null);
              }}
            />
          ) : null}
          {review?.drawer ? (
            <ReviewDrawer
              returnFocus={drawerOpener}
              onShow={(comment) => {
                // its section in the form, the preview scrolled to its pin (on a phone: the preview)
                review.closeDrawer();
                review.setActive(comment.id);
                review.setShowPins(true);
                select({ kind: 'section', id: comment.sectionId });
                setMobileView('preview');
                channel.revealPin(comment.id);
              }}
            />
          ) : null}
          {conflict ? (
            <Dialog
              open
              title={e.conflict.title}
              description={e.conflict.body}
              footer={
                <>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      autosave.acceptTheirs(conflict);
                      replace(conflict.draft);
                    }}
                  >
                    {e.conflict.theirs}
                  </Button>
                  <Button onClick={() => autosave.keepMine(conflict)}>{e.conflict.mine}</Button>
                </>
              }
            />
          ) : null}
        </div>
      </PreviewControlsProvider>
    </FlushContext.Provider>
  );
}

/** Marks "the next document is the one the approved changes made" (EditorShell's `assisted`). */
const PENDING = {} as InvitationDocument;

/** The phone's tab bar (MobileTabs, `h-14`): what the toasts keep clear of while it shows. */
const TAB_BAR_HEIGHT = '3.5rem';

/**
 * Below 1024px: [עריכה | תצוגה | עיצוב | פרסום] (§9B.3-D). A live invitation with changes since its
 * publish: "פרסום השינויים", with a dot — a phone's only sign of them (the top bar has no room for its
 * badge there).
 */
function MobileTabs({
  view,
  changes,
  onEdit,
  onPreview,
  onDesign,
  onPublish,
}: {
  view: MobileView;
  changes: boolean;
  onEdit: () => void;
  onPreview: () => void;
  onDesign: () => void;
  onPublish: () => void;
}) {
  const { t } = useUi();
  const m = t.editor.mobileTabs;
  const item = (label: string, Icon: typeof Eye, onClick: () => void, current = false, dot = false) => (
    <button
      type="button"
      onClick={onClick}
      aria-current={current || undefined}
      className={cn(
        'flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-[11px] leading-tight font-semibold',
        current ? 'text-ink' : 'text-muted',
      )}
    >
      <span className="relative flex">
        <Icon aria-hidden size={20} strokeWidth={1.75} className={Icon === Send ? 'icon-dir' : undefined} />
        {dot ? (
          <span
            aria-hidden
            data-testid="unpublished-dot"
            className="absolute -end-1 -top-0.5 size-2 rounded-full bg-warning ring-2 ring-surface"
          />
        ) : null}
      </span>
      {label}
    </button>
  );
  return (
    <nav
      aria-label={m.label}
      className="fixed inset-x-0 bottom-0 z-30 flex h-14 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {item(m.edit, PenLine, onEdit, view === 'edit')}
      {item(m.preview, Eye, onPreview, view === 'preview')}
      {item(m.design, Palette, onDesign)}
      {item(changes ? t.editor.publishChanges : m.publish, Send, onPublish, false, changes)}
    </nav>
  );
}
