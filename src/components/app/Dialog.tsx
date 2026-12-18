'use client';

import { X } from 'lucide-react';
import * as RadixDialog from '@radix-ui/react-dialog';
import { useLayoutEffect, useRef, type ReactElement, type ReactNode, type RefObject } from 'react';
import { useDir, type Dir } from './direction';
import { ModalScope } from './Hint';
import { IconButton } from './IconButton';
import { focusMovedOn, focusOpener, handFocusOver } from './opener';
import { escapeUnderToasts } from './escape-under-toasts';
import { cn } from './utils';

export type DialogProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional trigger element (rendered via `Dialog.Trigger asChild`). */
  trigger?: ReactElement;
  /**
   * A dialog opened from outside (`open`, no `trigger`): the button that opened it. Radix gives the
   * focus back only to its own trigger, so without one it would land on <body> when the dialog closes
   * and a keyboard or screen-reader user would start again from the top of the page. Left out, the
   * element that had the focus as the dialog opened gets it back (when it is still on the page) — a
   * menu's item, which is gone by then, hands over to the menu's button; a dialog that takes another's
   * place, to that one's opener; with the focus lost meanwhile (its button disabled while a request
   * ran), the control pressed last (opener.ts).
   */
  returnFocus?: RefObject<HTMLElement | null>;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Actions row, end-aligned (put the primary action last). */
  footer?: ReactNode;
  /** When set, shows a close (X) button with this aria-label. Esc and overlay click always close. */
  closeLabel?: string;
  /**
   * A form the person types into: a tap on the dimmed margin doesn't close it. On a phone that tap
   * is how the keyboard is put away, and closing would throw away what was typed. Esc, the X and the
   * footer's buttons still close.
   */
  keepOnOutside?: boolean;
  /** Next to the close button: the dialog's "?" (what each of its controls does). */
  help?: ReactNode;
  /** Direction of the portalled dialog. Defaults to the nearest `DirProvider`, then `<html dir>`. */
  dir?: Dir;
  className?: string;
};

/**
 * Modal dialog (§9B.2): max 560px, radius 16, shadow-lg, padding 24, title 18px/700, optional
 * description and footer. Radix Dialog (focus trap, Esc/overlay close, scroll lock); the dialog is
 * nested in the scrollable overlay so tall content scrolls instead of being clipped.
 */
export function Dialog({
  open,
  defaultOpen,
  onOpenChange,
  trigger,
  returnFocus,
  title,
  description,
  children,
  footer,
  closeLabel,
  keepOnOutside,
  help,
  dir: dirProp,
  className,
}: DialogProps) {
  const dir = useDir(dirProp);
  // Who had the focus as the dialog opened: read before Radix moves it in (its focus scope does that
  // in a passive effect, after this layout effect).
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    if (!trigger && !returnFocus) opener.current = focusOpener();
    const to = returnFocus ?? (trigger ? null : opener);
    // closing as another window opens in its place (the form → the plan's limit): that one gives the
    // focus back where this one would have (opener.ts)
    return () => handFocusOver(to?.current);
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
              'fixed inset-0 z-[66] grid place-items-center overflow-y-auto bg-[rgba(28,25,23,0.4)] p-4 sm:p-6',
              // motion-safe: a data-state selector would out-specify motion-reduce:animate-none.
              'motion-safe:data-[state=open]:animate-app-fade-in motion-safe:data-[state=closed]:animate-app-fade-out',
            )}
          >
            <RadixDialog.Content
              onPointerDownOutside={keepOnOutside ? (event) => event.preventDefault() : undefined}
              ref={content}
              // one Escape closes it, a toast over it or not
              onKeyDown={escapeUnderToasts(open, onOpenChange)}
              onCloseAutoFocus={(event) => {
                // closing took the focus somewhere on purpose (a row that jumps to its field): it stays
                if (focusMovedOn(content.current)) return event.preventDefault();
                const el = back?.current;
                // none, or gone meanwhile (a row that was deleted): Radix's own way
                if (!el?.isConnected) return;
                event.preventDefault();
                el.focus();
              }}
              className={cn(
                // min-w-0: a grid item may not grow past the screen because of a wide child
                'relative w-full max-w-[560px] min-w-0 rounded-dialog bg-surface p-5 shadow-lg outline-none sm:p-6',
                'motion-safe:data-[state=open]:animate-app-dialog-in motion-safe:data-[state=closed]:animate-app-dialog-out',
                className,
              )}
            >
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <RadixDialog.Title className="text-[18px] leading-snug font-bold">
                    {title}
                  </RadixDialog.Title>
                  {description != null && (
                    <RadixDialog.Description className="mt-1 text-[14px] text-muted">
                      {description}
                    </RadixDialog.Description>
                  )}
                </div>
                {closeLabel || help != null ? (
                  <div className="-me-2 -mt-1.5 flex shrink-0 items-center gap-0.5">
                    {help}
                    {closeLabel && (
                      <RadixDialog.Close asChild>
                        <IconButton label={closeLabel}>
                          <X />
                        </IconButton>
                      </RadixDialog.Close>
                    )}
                  </div>
                ) : null}
              </div>
              {children != null && <div className="mt-5">{children}</div>}
              {footer != null && (
                <div className="mt-6 flex flex-wrap items-center justify-end gap-2">{footer}</div>
              )}
            </RadixDialog.Content>
          </RadixDialog.Overlay>
        </RadixDialog.Portal>
      </ModalScope>
    </RadixDialog.Root>
  );
}
