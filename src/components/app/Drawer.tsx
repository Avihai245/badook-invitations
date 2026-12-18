'use client';

import { X } from 'lucide-react';
import * as RadixDialog from '@radix-ui/react-dialog';
import { useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { useDir, type Dir } from './direction';
import { ModalScope } from './Hint';
import { IconButton } from './IconButton';
import { focusMovedOn, focusOpener } from './opener';
import { escapeUnderToasts } from './escape-under-toasts';
import { cn } from './utils';

export type DrawerProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional trigger element (rendered via `Dialog.Trigger asChild`). */
  trigger?: ReactElement;
  /**
   * A drawer opened from outside (`open`, no `trigger`): the button that opened it. Radix gives the
   * focus back only to its own trigger, so without this it lands on <body> when the drawer closes
   * and a keyboard or screen-reader user starts again from the top of the page. Left out, the element
   * that had the focus as the drawer opened gets it back, as in Dialog (a menu's item: the menu's
   * button).
   */
  returnFocus?: RefObject<HTMLElement | null>;
  title: ReactNode;
  description?: ReactNode;
  /** aria-label of the close button (required — no built-in strings). */
  closeLabel: string;
  children?: ReactNode;
  /** Sticky footer (actions), end-aligned. */
  footer?: ReactNode;
  /** Next to the close button: the panel's "?" (what each of its controls does). */
  help?: ReactNode;
  /**
   * Direction of the portalled panel. Defaults to the nearest `DirProvider`, then `<html dir>`.
   * The panel is attached to the inline-END edge: right in LTR, left in RTL.
   */
  dir?: Dir;
  className?: string;
};

/**
 * Side sheet (§9B.2): 480px (full width on mobile) from the inline-end, overlay rgba(28,25,23,.4),
 * title + close button; 200ms slide/fade, none under prefers-reduced-motion. Radix Dialog underneath
 * (focus trap, Esc/overlay close, scroll lock). The panel is nested in the overlay, which carries
 * `dir`, so `inset-inline-end` resolves against the right direction whatever `<html dir>` says.
 */
export function Drawer({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  returnFocus,
  title,
  description,
  closeLabel,
  children,
  footer,
  help,
  dir: dirProp,
  className,
}: DrawerProps) {
  const dir = useDir(dirProp);
  // who had the focus as the drawer opened (before Radix moves it in), as in Dialog
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open || trigger || returnFocus) return;
    opener.current = focusOpener();
  }, [open, trigger, returnFocus]);
  const back = returnFocus ?? (trigger ? undefined : opener);
  const content = useRef<HTMLDivElement>(null);
  return (
    <RadixDialog.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger && <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger>}
      {/* a "?" in here doesn't open the help panel behind the window (Hint's ModalScope) */}
      <ModalScope>
        <RadixDialog.Portal>
          <RadixDialog.Overlay
            dir={dir}
            className={cn(
              'fixed inset-0 z-[66] bg-[rgba(28,25,23,0.4)]',
              // motion-safe: a data-state selector would out-specify motion-reduce:animate-none.
              'motion-safe:data-[state=open]:animate-app-fade-in motion-safe:data-[state=closed]:animate-app-fade-out',
            )}
          >
            <RadixDialog.Content
              ref={content}
              // one Escape closes it, a toast over it or not
              onKeyDown={escapeUnderToasts(open, onOpenChange)}
              onCloseAutoFocus={(event) => {
                // closing took the focus somewhere on purpose: it stays
                if (focusMovedOn(content.current)) return event.preventDefault();
                const el = back?.current;
                // none, or gone meanwhile: Radix's own way
                if (!el?.isConnected) return;
                event.preventDefault();
                el.focus();
              }}
              className={cn(
                'slide-from-end absolute inset-y-0 end-0 flex w-full max-w-[480px] flex-col bg-surface shadow-lg outline-none',
                'motion-safe:data-[state=open]:animate-app-drawer-in motion-safe:data-[state=closed]:animate-app-drawer-out',
                className,
              )}
            >
              <div className="flex items-start gap-3 border-b border-line py-4 ps-5 pe-3">
                <div className="min-w-0 flex-1 pt-1">
                  <RadixDialog.Title className="text-[18px] leading-snug font-bold">
                    {title}
                  </RadixDialog.Title>
                  {description != null && (
                    <RadixDialog.Description className="mt-0.5 text-[13px] text-muted">
                      {description}
                    </RadixDialog.Description>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {help}
                  <RadixDialog.Close asChild>
                    <IconButton label={closeLabel}>
                      <X />
                    </IconButton>
                  </RadixDialog.Close>
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">{children}</div>
              {footer != null && (
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-4">
                  {footer}
                </div>
              )}
            </RadixDialog.Content>
          </RadixDialog.Overlay>
        </RadixDialog.Portal>
      </ModalScope>
    </RadixDialog.Root>
  );
}
