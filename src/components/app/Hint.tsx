'use client';

import { CircleHelp, Info } from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import * as Tooltip from '@radix-ui/react-tooltip';
import {
  createContext,
  isValidElement,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useDir } from './direction';
import { cn } from './utils';

/** What every <AreaHelp> card ends with (the host app: a way to ask the support assistant). */
const AreaFooter = createContext<ReactNode>(null);

/** The modal dialog a part of the page is in (see <ModalScope>). */
export interface ModalScopeValue {
  /** closes the dialog, so that what opens next (the help panel) is in front and answers at once */
  handOff?: () => void;
}

const Modal = createContext<ModalScopeValue | null>(null);

/**
 * Marks its children as inside a modal dialog. The help panel that an <AreaHelp> card's footer opens
 * (HintProvider's `areaFooter`: the guide, the assistant) would sit behind the dialog, under its
 * pointer lock: a tap meant for the panel lands on the dialog's overlay. So inside a modal the card
 * has no footer, unless the dialog can make way: with `handOff` (closes the dialog) the footer stays,
 * and its buttons call `handOff` before they open the panel. <Dialog> and <Drawer> set one around
 * their content; a modal built another way sets its own.
 */
export function ModalScope({ handOff, children }: { handOff?: () => void; children: ReactNode }) {
  const value = useMemo(() => ({ handOff }), [handOff]);
  return <Modal.Provider value={value}>{children}</Modal.Provider>;
}

/** The modal dialog around this part of the page (null: none), for a help footer to make way. */
export const useModalScope = () => useContext(Modal);

/** Wrap a group of hinted buttons (the host app mounts one for all its pages). */
export function HintProvider({
  children,
  areaFooter = null,
}: {
  children: ReactNode;
  areaFooter?: ReactNode;
}) {
  return (
    <AreaFooter.Provider value={areaFooter}>
      <Tooltip.Provider delayDuration={250} skipDelayDuration={200}>
        {children}
      </Tooltip.Provider>
    </AreaFooter.Provider>
  );
}

/** A disabled `<button>` (or a `<Button disabled>`) takes no pointer or focus events. */
export const isDisabledElement = (node: ReactNode): boolean =>
  isValidElement<{ disabled?: unknown }>(node) && node.props.disabled === true;

/**
 * Stands in for a disabled control as the trigger of its tooltip: the control itself gets no pointer
 * or focus events, so the wrapper takes them (hover, and a tab stop so keyboards can read the reason).
 */
export function DisabledTrigger({
  children,
  focusable = true,
  className,
  ...props
}: ComponentProps<'span'> & {
  /** a tab stop of its own (off for controls whose reason is a nicety, e.g. undo) */
  focusable?: boolean;
}) {
  return (
    <span
      {...props}
      tabIndex={focusable ? 0 : undefined}
      data-disabled-hint=""
      className={cn(
        'inline-flex max-w-full cursor-not-allowed rounded-btn focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&>*]:pointer-events-none',
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Radix closes a tooltip when the page scrolls under its trigger. A Tab to a button below the fold
 * scrolls the page to bring it into view, so the explanation that the focus opened was gone at once.
 * So a scroll doesn't close one whose trigger has the focus (it moves with its button, and stays until
 * the focus leaves or Escape, like every other close); one over a button without the focus (the
 * pointer's) still closes.
 */
function scrolledWhileFocused(trigger: Element | null): boolean {
  // Radix closes it from its own scroll listener: the event being handled then is that scroll
  if (typeof window === 'undefined' || window.event?.type !== 'scroll') return false;
  const active = document.activeElement;
  return !!trigger && !!active && trigger.contains(active);
}

/**
 * What a button does, on hover and keyboard focus: a dark bubble next to it (Radix Tooltip). The
 * trigger keeps its own accessible name; the explanation is its description. Touch devices get the
 * same text from the area's <AreaHelp>.
 *
 * A disabled child still explains itself: it is wrapped in a focusable span that takes the pointer and
 * the focus, and the bubble shows `disabledText` (why it can't be used now) when given.
 */
export function Hint({
  text,
  disabledText,
  children,
  side = 'top',
  className,
}: {
  text: ReactNode;
  /** shown instead of `text` while the child is disabled: why it can't be used right now */
  disabledText?: ReactNode;
  children: ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** classes of the wrapper a disabled child gets (e.g. `w-full` for a full-width button) */
  className?: string;
}) {
  const dir = useDir();
  const disabled = isDisabledElement(children);
  // typed as Radix types it; with asChild it is the child (a button, a link, the disabled one's span)
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip.Root
      open={open}
      onOpenChange={(next) => {
        if (!next && scrolledWhileFocused(trigger.current)) return;
        setOpen(next);
      }}
    >
      <Tooltip.Trigger asChild ref={trigger}>
        {disabled ? <DisabledTrigger className={className}>{children}</DisabledTrigger> : children}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={12}
          dir={dir}
          className="z-[80] max-w-[280px] rounded-[10px] bg-inverse px-3 py-2 text-[12.5px] leading-[1.45] text-white shadow-lg data-[state=delayed-open]:animate-app-fade-in motion-reduce:animate-none"
        >
          {disabled && disabledText != null ? disabledText : text}
          <Tooltip.Arrow className="fill-inverse" width={10} height={5} />
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

/**
 * An ⓘ that explains a number or a word on the screen. Opens with a tap, a click or the keyboard — a
 * tooltip (<Hint>) opens on hover and focus only, so on a phone a tap on it showed nothing. The bubble
 * is a dialog named like its button, and its text is the dialog's description.
 */
export function InfoTip({
  text,
  label,
  className,
  testId,
}: {
  text: ReactNode;
  /**
   * the button's accessible name, short, and what it explains ("Explanation: the score"), so that
   * two ⓘ on one screen don't share a name; the text itself is what opens
   */
  label: string;
  className?: string;
  testId?: string;
}) {
  const dir = useDir();
  const id = useId();
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          id={`${id}-trigger`}
          aria-label={label}
          data-testid={testId}
          className={cn(
            // 24px to the eye, 44px to the finger
            "relative inline-grid size-6 shrink-0 place-items-center rounded-full after:absolute after:-inset-2.5 after:content-[''] text-faint transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand data-[state=open]:text-brand-deep",
            className,
          )}
        >
          <Info aria-hidden className="size-4" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          dir={dir}
          side="top"
          sideOffset={6}
          collisionPadding={12}
          aria-labelledby={`${id}-trigger`}
          aria-describedby={`${id}-text`}
          className="z-[80] max-w-[min(300px,calc(100vw-24px))] rounded-[10px] bg-inverse px-3 py-2 text-[12.5px] leading-[1.45] text-white shadow-lg outline-none data-[state=open]:animate-app-fade-in motion-reduce:animate-none"
        >
          <div id={`${id}-text`}>{text}</div>
          <Popover.Arrow className="fill-inverse" width={10} height={5} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export interface AreaHelpItem {
  icon?: ReactNode;
  label: ReactNode;
  text: ReactNode;
}

type AreaHelpProps = {
  items: readonly AreaHelpItem[];
  /** one line under the title, before the list */
  intro?: ReactNode;
  /**
   * The card's last line from <HintProvider areaFooter> (the guide, the assistant); false leaves it
   * out. Inside a modal (a <ModalScope>: any <Dialog> or <Drawer>) it is left out by itself, unless
   * the modal makes way — what it opens would sit behind the dialog.
   */
  footer?: boolean;
  className?: string;
} & (
  | {
      /** the card's title, which also names the ? button ("Colors: what each thing does") */
      title: string;
      /** the ? button's accessible name, when the title alone wouldn't say which area it explains */
      label?: string;
    }
  | { title: ReactNode; label: string }
);

/**
 * "What does each button here do?" — a ? button that opens a card listing the area's buttons with
 * an explanation each. Works the same with a mouse, a keyboard and a finger. The button is named
 * after the area it explains (by default the card's title), so two "?" on a screen don't share a
 * name; the card is a dialog named by its title.
 */
export function AreaHelp({ label, title, items, intro, footer = true, className }: AreaHelpProps) {
  const dir = useDir();
  const id = useId();
  const areaFooter = useContext(AreaFooter);
  const modal = useContext(Modal);
  // in a modal dialog only when the dialog makes way for the panel the footer opens
  const end = footer && (!modal || modal.handOff) ? areaFooter : null;
  const name = label ?? (typeof title === 'string' ? title : undefined);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={name}
          title={name}
          data-testid="area-help"
          className={cn(
            'inline-grid size-8 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-subtle hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand data-[state=open]:bg-brand-soft data-[state=open]:text-brand-deep',
            className,
          )}
        >
          <CircleHelp aria-hidden size={18} strokeWidth={1.75} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          dir={dir}
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby={`${id}-title`}
          aria-describedby={intro != null ? `${id}-intro` : undefined}
          // fits the room on screen: the list scrolls, the title and the footer stay in view
          className="z-[70] flex max-h-[min(70dvh,var(--radix-popover-content-available-height))] w-[min(360px,calc(100vw-24px))] flex-col rounded-[14px] border border-line bg-surface p-4 shadow-lg outline-none data-[state=open]:animate-app-dialog-in motion-reduce:animate-none"
        >
          <p id={`${id}-title`} className="shrink-0 text-[14px] font-bold">
            {title}
          </p>
          {intro != null ? (
            <p id={`${id}-intro`} className="mt-1 shrink-0 text-[12.5px] text-muted">
              {intro}
            </p>
          ) : null}
          {/* a long list scrolls: focusable and named, so the keyboard reaches every line of it */}
          <ul
            tabIndex={0}
            aria-labelledby={`${id}-title`}
            data-testid="area-help-list"
            className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain rounded-[6px] outline-offset-2 focus-visible:outline-2 focus-visible:outline-brand"
          >
            {items.map((item, i) => (
              <li key={i} className="flex items-start gap-3">
                {item.icon ? (
                  <span
                    aria-hidden
                    className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-[8px] bg-subtle text-ink [&_svg]:size-[15px]"
                  >
                    {item.icon}
                  </span>
                ) : null}
                <span className="min-w-0">
                  <span className="block text-[13px] font-semibold">{item.label}</span>
                  <span className="block text-[12.5px] leading-[1.5] text-muted">{item.text}</span>
                </span>
              </li>
            ))}
          </ul>
          {end ? <div className="mt-3 shrink-0 border-t border-line pt-3">{end}</div> : null}
          <Popover.Arrow className="fill-surface" width={12} height={6} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
