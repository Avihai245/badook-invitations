'use client';

import { CircleAlert, CircleCheck, CircleDashed, Trash2 } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useUi } from '@/lib/i18n/client';
import {
  applyEdits,
  editFields,
  type EditAnswer,
  type EditContext,
  type EditLine,
  type EditOp,
  type EditResult,
} from '../assist/edits';
import type { InvitationDocument, Locale } from '../contracts/types';
import { sectionName } from './fields/fields';

/** The longest piece of a new text the list of changes shows. */
const SNIPPET = 220;
/** The most rows of a list a change shows before "and N more". */
const ROWS = 6;

const sectionIdIn = (path: string) => /^sections\.@([^.]+)/.exec(path)?.[1];
const cut = (text: string) => (text.length > SNIPPET ? `${text.slice(0, SNIPPET).trimEnd()}…` : text);

export interface EditRow {
  line: EditLine;
  op: EditOp;
}

export interface EditPreview {
  /** what the answer does to the invitation as it is right now (null: no answer yet) */
  preview: EditResult | null;
  /** the changes that will be made, and the ones that won't (each with its reason) */
  will: EditRow[];
  wont: EditRow[];
  /** the parts of the host's words the model could not read */
  unclear: string[];
  /** the part of the invitation a change is in, by the name the editor's list gives it */
  where(op: EditOp, line: EditLine): string | null;
  /** the names of the parts the approved changes are in, each once */
  places(): string[];
  /** one change as a row of the list (`<li>`) */
  row(row: EditRow, key: number | string): ReactNode;
  /** a row for words that were not understood */
  unclearRow(words: string, key: number | string): ReactNode;
}

/**
 * What an answer of "write what to change" (assist/edits.ts) does to an invitation, as the list the host
 * approves: where each change is, what it is, and the new value itself. The editor's dialog and the
 * agent's card read the same rows.
 */
export function useEditPreview(
  doc: InvitationDocument | null,
  ctx: EditContext | null,
  answer: { answer: EditAnswer; locale: Locale } | null,
  /** `waiting`: the rows are an offer that is still to be approved, so none of them reads as made */
  { waiting = false }: { waiting?: boolean } = {},
): EditPreview {
  const { t, fmt, plural, locale: ui } = useUi();
  const e = t.editor;
  const A = e.assist;

  const preview = useMemo(
    () => (answer && doc && ctx ? applyEdits(doc, ctx, answer.answer, answer.locale) : null),
    [answer, doc, ctx],
  );
  const kinds = useMemo(
    () => (preview && answer && ctx ? editFields(preview.doc, answer.locale, ctx) : null),
    [preview, answer, ctx],
  );
  const rows: EditRow[] = useMemo(
    () => preview?.lines.map((line, i) => ({ line, op: answer!.answer.ops[i]! })) ?? [],
    [preview, answer],
  );
  const will = rows.filter((r) => r.line.ok);
  const wont = rows.filter((r) => !r.line.ok);
  const unclear = answer?.answer.unclear ?? [];

  const where = (op: EditOp, line: EditLine): string | null => {
    const named = (id?: string) => {
      const section =
        preview?.doc.sections.find((s) => s.id === id) ?? doc?.sections.find((s) => s.id === id);
      return section ? sectionName(section, e, answer?.locale ?? doc?.defaultLocale ?? 'he') : null;
    };
    switch (op.op) {
      case 'set': {
        if (op.path.startsWith('sections.')) return named(sectionIdIn(op.path));
        if (op.path.startsWith('event.')) return A.where.event;
        if (op.path.startsWith('hosts.')) return A.where.hosts;
        if (op.path.startsWith('cover.')) return e.names.cover;
        return null;
      }
      case 'add_section':
        return line.ok ? named(line.sectionId) : null;
      case 'remove_section':
      case 'move_section':
        return named(op.id);
      case 'add_items':
        return named(sectionIdIn(op.list));
      case 'remove_item':
        return named(sectionIdIn(op.path));
      case 'colours':
      case 'font':
        return A.where.design;
    }
  };

  /** The new value itself, so what is approved is what was read — not only the model's word for it. */
  const detail = (op: EditOp, line: EditLine): ReactNode => {
    if (op.op === 'set') {
      const kind = kinds?.get(op.path)?.kind;
      const v = op.value;
      if (typeof v === 'boolean')
        return op.path.endsWith('.enabled')
          ? v
            ? A.values.shown
            : A.values.hidden
          : v
            ? A.values.on
            : A.values.off;
      if (kind === 'choice') return null;
      if (v === null || v === '') return A.values.empty;
      if (kind === 'date' && typeof v === 'string') {
        const at = new Date(`${v}T12:00:00Z`);
        return Number.isNaN(at.getTime())
          ? v
          : new Intl.DateTimeFormat(ui === 'he' ? 'he-IL' : 'en-GB', {
              dateStyle: 'full',
              timeZone: 'UTC',
            }).format(at);
      }
      return <bdi className="whitespace-pre-line">{cut(String(v))}</bdi>;
    }
    if (op.op === 'add_items') {
      const shown = op.items.slice(0, ROWS);
      return (
        <>
          {line.ok && line.replaced ? (
            <span className="block font-semibold text-ink">{plural(A.values.replaces, line.replaced)}</span>
          ) : null}
          {shown.map((item, i) => {
            const [first, ...rest] = Object.values(item);
            return (
              <span key={i} className="block">
                <bdi className="font-semibold">{first || A.values.empty}</bdi>
                {rest.map((value, k) => (
                  <span key={k}>
                    {' · '}
                    <bdi>{value ? cut(value) : A.values.empty}</bdi>
                  </span>
                ))}
              </span>
            );
          })}
          {op.items.length > ROWS ? (
            <span className="block">{fmt(A.values.more, { n: op.items.length - ROWS })}</span>
          ) : null}
          {line.ok && line.dropped ? (
            <span className="block font-semibold text-ink">{plural(A.values.dropped, line.dropped)}</span>
          ) : null}
        </>
      );
    }
    if (op.op === 'colours')
      return (
        <span className="flex flex-wrap items-center gap-1.5">
          {Object.entries(op.values).map(([key, value]) => (
            <span key={key} className="inline-flex items-center gap-1">
              <span
                aria-hidden
                className="inline-block size-4 rounded-full border border-line"
                style={{ backgroundColor: value }}
              />
              <bdi dir="ltr">{value}</bdi>
            </span>
          ))}
        </span>
      );
    return null;
  };

  const row = ({ op, line }: EditRow, key: number | string) => {
    const name = where(op, line);
    const more = line.ok ? detail(op, line) : null;
    const gone = line.ok && (op.op === 'remove_section' || op.op === 'remove_item');
    return (
      <li
        key={key}
        className={
          !line.ok
            ? 'flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]'
            : gone
              ? 'flex items-start gap-2 rounded-btn bg-subtle px-2.5 py-1.5 text-[13.5px]'
              : waiting
                ? 'flex items-start gap-2 rounded-btn bg-brand-soft/50 px-2.5 py-1.5 text-[13.5px]'
                : 'flex items-start gap-2 rounded-btn bg-success-bg/60 px-2.5 py-1.5 text-[13.5px]'
        }
      >
        {!line.ok ? (
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        ) : gone ? (
          <Trash2 aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
        ) : waiting ? (
          <CircleDashed aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-strong" />
        ) : (
          <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        )}
        <span className="min-w-0">
          {name ? <b className="font-bold">{name}: </b> : null}
          {line.note || A.ops[line.op]}
          {more ? <span className="mt-0.5 block text-[12.5px] text-muted">{more}</span> : null}
          {!line.ok ? <span className="block text-[12.5px] text-muted">{A.reasons[line.reason]}</span> : null}
        </span>
      </li>
    );
  };

  const unclearRow = (words: string, key: number | string) => (
    <li key={key} className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <span className="min-w-0">
        <bdi>“{words}”</bdi>
        <span className="block text-[12.5px] text-muted">{A.unclearWhy}</span>
      </span>
    </li>
  );

  const places = () => [...new Set(will.map((r) => where(r.op, r.line)).filter((n): n is string => !!n))];

  return { preview, will, wont, unclear, where, places, row, unclearRow };
}
