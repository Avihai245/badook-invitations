'use client';

import { ArrowDown, ArrowUp, Copy, EyeOff, Lock, MoreHorizontal, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { AiUpsellDialog } from '@/features/billing/AiUpsell.client';
import { packageFor, planForPackage } from '@/features/flags/features';
import { Button, Card, cn, IconButton, Menu, Switch, useMedia, useToast } from '@/components/app';
import { fmt } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import { borrowedCopy } from '../templates/seed-document';
import { LOCKED_TYPES, placeOf, restoreSection, SINGLE } from './catalog';
import { AssistBar } from './AssistBar';
import { sectionName, useFocusRequest } from './fields/fields';
import { EDITOR_FORM_ID } from './form-focus';
import { GlobalPanel } from './panels/GlobalPanels';
import { ReviewTextsNote, SectionForm } from './panels/SectionForms';
import { insertAt, moveAt, uniqueId } from './paths';
import { withoutPresentation } from './presentation';
import { useEditor } from './state/EditorProvider';
import { HelpFor } from '../app/HelpFor';
import { PANEL_HELP } from './panel-help';
import { SectionHelp, sectionHelpKey } from './SectionHelp';

/** The form panel (§9B.3-D): title + helper line, then the cards of the selected section or panel. */
export function FormPanel({ className }: { className?: string }) {
  const { doc, defaults, selection, select, apply, features } = useEditor();
  const desktop = useMedia('(min-width: 1024px)', true);
  const { t, locale } = useUi();
  const { toast } = useToast();
  const e = t.editor;
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  // the document as it is now, for the "undo" of a toast that outlives the render it was made in
  const docNow = useRef(doc);
  docNow.current = doc;
  useFocusRequest(ref);
  // the editor's main landmark (one per page): the skip link's and a keyboard-chosen rail row's target
  const landmark = { id: EDITOR_FORM_ID, tabIndex: -1, 'data-testid': 'form-panel' } as const;

  const index = selection.kind === 'section' ? doc.sections.findIndex((s) => s.id === selection.id) : -1;
  const section = index >= 0 ? doc.sections[index] : undefined;

  // The selected section disappeared (undo, delete): fall back to the hero.
  useEffect(() => {
    if (selection.kind === 'section' && !section) {
      const hero = doc.sections.find((s) => s.type === 'hero');
      if (hero) select({ kind: 'section', id: hero.id });
    }
  }, [selection, section, doc.sections, select]);

  // Scroll back to the top when another section/panel opens.
  const key = selection.kind === 'section' ? `s:${selection.id}` : `p:${selection.panel}`;
  useEffect(() => {
    ref.current?.scrollTo({ top: 0 });
  }, [key]);

  // the guests' replies aren't in the plan: what they do is shown in place of the form's settings
  const locked = section?.type === 'rsvp' && features.rsvp === 'plan';

  let title: string;
  let sub: string;
  let body: React.ReactNode;
  let menu: React.ReactNode = null;
  if (selection.kind === 'panel') {
    title = e.names[selection.panel];
    sub = e.panels[selection.panel];
    body = <GlobalPanel panel={selection.panel} />;
  } else if (section) {
    title = sectionName(section, e, locale);
    sub = e.panels[section.type === 'text' ? 'text' : section.type];
    body = locked ? <RsvpLocked /> : <SectionForm section={section} index={index} />;
    if (!LOCKED_TYPES.includes(section.type)) {
      const middle = doc.sections.filter((s) => !LOCKED_TYPES.includes(s.type));
      const pos = middle.indexOf(section);
      const m = e.sectionMenu;
      const moveTo = (other: number) => {
        const target = middle[other];
        if (!target) return;
        apply((d) => moveAt(d, 'sections', index, d.sections.indexOf(target)), null);
      };
      menu = (
        <Menu
          trigger={
            <IconButton label={m.label}>
              <MoreHorizontal />
            </IconButton>
          }
          items={[
            ...(pos > 0 ? [{ label: m.moveUp, icon: <ArrowUp />, onSelect: () => moveTo(pos - 1) }] : []),
            ...(pos < middle.length - 1
              ? [{ label: m.moveDown, icon: <ArrowDown />, onSelect: () => moveTo(pos + 1) }]
              : []),
            // a section an invitation has once (the RSVP, the guests' gallery) has no copy
            ...(!SINGLE.includes(section.type)
              ? [
                  {
                    label: m.duplicate,
                    icon: <Copy />,
                    onSelect: () => {
                      // without the `cinematic` feature a copy is its content only (the server
                      // would refuse its picture, layout and motion as new)
                      const clone = structuredClone(section);
                      const copy = {
                        ...(features.cinematic === false ? withoutPresentation(clone) : clone),
                        id: uniqueId(
                          section.id.replace(/-\d+$/, ''),
                          doc.sections.map((s) => s.id),
                        ),
                      };
                      apply((d) => insertAt(d, 'sections', copy, index + 1), null);
                      select({ kind: 'section', id: copy.id });
                      toast({ title: fmt(m.duplicated, { name: title }), variant: 'success' });
                    },
                  },
                ]
              : []),
            { type: 'separator' as const },
            {
              label: m.delete,
              icon: <Trash2 />,
              danger: true,
              onSelect: () => {
                const neighbour =
                  middle[pos + 1] ?? middle[pos - 1] ?? doc.sections.find((s) => s.type === 'hero');
                const place = placeOf(doc, section.id);
                apply((d) => ({ ...d, sections: d.sections.filter((s) => s.id !== section.id) }), null);
                if (neighbour) select({ kind: 'section', id: neighbour.id });
                toast({
                  title: fmt(m.deleted, { name: title }),
                  action: {
                    label: m.undo,
                    altText: t.editor.undo,
                    // this section back where it was, into the document as it is by now: not an undo of
                    // whatever happened last (a switch flipped since, another section deleted after it)
                    onClick: () => {
                      if (!restoreSection(docNow.current, section, place)) {
                        toast({ title: fmt(m.undoGone, { name: title }) });
                        return;
                      }
                      apply((d) => restoreSection(d, section, place) ?? d, null);
                      select({ kind: 'section', id: section.id });
                    },
                  },
                });
              },
            },
          ]}
        />
      );
    }
  } else {
    return <main ref={ref} className={cn(className, 'outline-none')} {...landmark} />;
  }

  const reviewTexts = section?.type === 'hero' && borrowedCopy(defaults, doc.eventType);
  const setEnabled = (on: boolean) =>
    section &&
    apply(
      (d) => ({
        ...d,
        sections: d.sections.map((s) => (s.id === section.id ? { ...s, enabled: on } : s)),
      }),
      null,
    );

  return (
    <main ref={ref} className={cn(className, 'outline-none')} aria-labelledby={titleId} {...landmark}>
      {features.assist && desktop ? (
        // "write what to change": stays in reach while the form scrolls (a phone has it under the top bar)
        <div className="sticky top-0 z-10 -mx-5 -mt-5 mb-3 bg-canvas px-5 pb-2 pt-4">
          <AssistBar />
        </div>
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h2 id={titleId} className="text-[18px] font-bold">
              {title}
            </h2>
            {selection.kind === 'panel' ? (
              selection.panel === 'cover' ? (
                <>
                  <SectionHelp helpKey="cover" name={title} />
                  <HelpFor area={PANEL_HELP.cover} />
                </>
              ) : (
                <HelpFor area={PANEL_HELP[selection.panel]} />
              )
            ) : section ? (
              <SectionHelp helpKey={sectionHelpKey(section)} name={title} />
            ) : null}
          </div>
          <p className="mt-0.5 text-[13px] text-muted">{sub}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {section && !locked && !LOCKED_TYPES.includes(section.type) ? (
            // The compact tablet rail has no switches: the section's visibility is here instead.
            <span className="hidden lg:max-xl:inline-flex">
              <Switch
                label={fmt(e.rail.toggle, { name: title })}
                checked={section.enabled}
                onCheckedChange={setEnabled}
              />
            </span>
          ) : null}
          {menu}
        </div>
      </div>
      {section && !locked && !section.enabled ? (
        // hidden: nothing below shows on the invitation or blocks publishing (validateDocument skips it)
        <Card padding="sm" className="mt-4" data-testid="hidden-section-note">
          <div className="flex items-start gap-3">
            <EyeOff aria-hidden size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-muted" />
            <div className="flex-1">
              <p className="text-[13px] text-muted">{e.hiddenSection.text}</p>
              <Button size="sm" variant="secondary" className="mt-2.5" onClick={() => setEnabled(true)}>
                {e.hiddenSection.show}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
      {reviewTexts ? <ReviewTextsNote /> : null}
      <div key={key}>{body}</div>
      <Card padding="sm" tone="info" className="mt-4">
        <div className="flex items-start gap-3">
          <Sparkles aria-hidden size={18} strokeWidth={1.75} className="shrink-0 text-info" />
          <p className="flex-1 text-[12px] text-info-strong">{e.tip}</p>
        </div>
      </Card>
    </main>
  );
}

/** The RSVP section where the event's plan doesn't include the replies: why it isn't shown, and its demo. */
function RsvpLocked() {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const L = t.editor.rsvpLocked;
  const plan = t.billing.upgrade.planNames[planForPackage(packageFor('rsvp'))];
  return (
    <Card padding="sm" className="mt-4" data-testid="rsvp-locked">
      <div className="flex items-start gap-3">
        <Lock aria-hidden size={18} strokeWidth={1.75} className="mt-0.5 shrink-0 text-brand-deep" />
        <div className="flex-1">
          <p className="text-[14px]">{fmt(L.text, { plan })}</p>
          <Button ref={button} size="sm" icon={<Sparkles />} className="mt-3" onClick={() => setOpen(true)}>
            {L.cta}
          </Button>
        </div>
      </div>
      {open ? (
        <AiUpsellDialog tool="rsvp" newTab returnFocus={button} onClose={() => setOpen(false)} />
      ) : null}
    </Card>
  );
}
