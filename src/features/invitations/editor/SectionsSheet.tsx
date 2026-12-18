'use client';

import { X } from 'lucide-react';
import * as RadixDialog from '@radix-ui/react-dialog';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { IconButton, ModalScope, useDir } from '@/components/app';
import { focusMovedOn, focusOpener, handFocusOver } from '@/components/app/opener';
import { useUi } from '@/lib/i18n/client';
import { Rail } from './Rail';

/**
 * The rail as a bottom sheet on small screens (EditorShell). It opens from the phone's bar ("edit",
 * "design") without a Radix trigger, so Radix would give the focus to <body> as it closes: it goes back
 * to the bar's button that opened it (Escape, "close"), or stays where the choice of a section put it
 * (the form, Rail's focusEditorForm).
 */
export function SectionsSheet({
  open,
  onOpenChange,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: () => void;
}) {
  const { t } = useUi();
  const dir = useDir();
  // a section being moved: Escape cancels the move ("Esc cancels", the list's instructions say) and
  // leaves the sheet open
  const dragging = useRef(false);
  useEffect(() => {
    dragging.current = false;
  }, [open]);
  // who had the focus as it opened: read before Radix moves it in (as components/app/Dialog does)
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (open) opener.current = focusOpener();
  }, [open]);
  const content = useRef<HTMLDivElement>(null);
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      {/* the rail's "?" cards keep "in the guide" and "ask the assistant": the sheet closes first, so
          the help panel isn't left behind its overlay, where a tap on it would only close the sheet —
          and the panel, closing, gives the focus back to the bar's button that opened the sheet, not
          to the card's button, gone with the sheet */}
      <ModalScope
        handOff={() => {
          handFocusOver(opener.current, content.current);
          onOpenChange(false);
        }}
      >
        <RadixDialog.Portal>
          {/* The sheet is inside the overlay, as in components/app/Dialog: the overlay is what locks the
              page's scroll, and only what is under it in the React tree — the "add section" list and the
              help bubbles, which open in portals — may still be scrolled by touch. */}
          <RadixDialog.Overlay className="fixed inset-0 z-[60] bg-[rgba(28,25,23,0.4)] motion-safe:data-[state=open]:animate-app-fade-in lg:hidden">
            <RadixDialog.Content
              ref={content}
              dir={dir}
              onEscapeKeyDown={(e) => {
                if (dragging.current) e.preventDefault();
              }}
              onCloseAutoFocus={(event) => {
                // a section chosen with the keyboard took the focus on to the form: it stays there
                if (focusMovedOn(content.current)) return event.preventDefault();
                const el = opener.current;
                if (!el?.isConnected) return;
                event.preventDefault();
                el.focus();
              }}
              className="fixed inset-x-0 bottom-0 flex max-h-[80dvh] flex-col rounded-t-dialog bg-surface shadow-lg outline-none"
            >
              <div className="flex items-center justify-between border-b border-line px-4 py-2">
                <RadixDialog.Title className="text-[15px] font-bold">
                  {t.editor.sectionsSheet}
                </RadixDialog.Title>
                <RadixDialog.Close asChild>
                  <IconButton label={t.common.close}>
                    <X />
                  </IconButton>
                </RadixDialog.Close>
              </div>
              <RadixDialog.Description className="sr-only">{t.editor.rail.label}</RadixDialog.Description>
              <div className="flex min-h-0 flex-1 flex-col [&_aside]:min-h-0 [&_aside]:flex-1">
                <Rail onNavigate={onNavigate} onDragging={(on) => (dragging.current = on)} />
              </div>
            </RadixDialog.Content>
          </RadixDialog.Overlay>
        </RadixDialog.Portal>
      </ModalScope>
    </RadixDialog.Root>
  );
}
