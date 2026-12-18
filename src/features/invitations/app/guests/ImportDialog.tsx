'use client';

import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Info, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, useTransition, type DragEvent } from 'react';
import { Button, Dialog, useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { guestPhone } from '../../lib/guest-list';
import { nativeName } from '../../lib/locales';
import { hostApi, loginUrl } from '../api';
import { GuestsNote } from './GuestsNote';
import {
  csvCell,
  decodeCsv,
  isLegacyExcel,
  issuesByRow,
  MAX_IMPORT_ROWS,
  parseCsv,
  readGuestRows,
  whatsappCapable,
  type Cell,
  type ColumnKey,
  type ImportPreview,
} from '../../lib/guest-import';

/** Rows per request (the host API takes up to 512KB of JSON). */
const BATCH = 1000;
const SHOWN_ISSUES = 8;

/**
 * A spreadsheet file → its first sheet's rows: .xlsx via read-excel-file, CSV decoded here (UTF-8 or
 * Excel's Hebrew Windows-1255). The old binary .xls can't be read — the host is told how to re-save it.
 */
async function readSheet(file: File): Promise<Cell[][]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isLegacyExcel(bytes)) throw new Error('old_excel');
  const name = file.name.toLowerCase();
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!zip && (/\.(csv|txt|tsv)$/.test(name) || file.type === 'text/csv')) return parseCsv(decodeCsv(bytes));
  const { readSheet: read } = await import('read-excel-file/universal');
  try {
    return (await read(file)) as Cell[][];
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 'XLS_FILE_NOT_SUPPORTED') throw new Error('old_excel');
    throw err;
  }
}

/** The sample file (CSV with a BOM, so Excel opens the Hebrew right). */
export function downloadSample(rows: string[][], fileName: string) {
  const csv = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Import guests from Excel or CSV: pick or drop a file → the columns found, the rows it can't use
 * (and any past the 5,000-row limit), landlines WhatsApp can't reach, and a sample of the guests →
 * import (in batches). A guest already on the list (by phone, or by name without one) is updated.
 * When the plan's limit stops it after some batches went in, the dialog stays open and says what was
 * added and what was not (the list behind it already shows the guests who went in).
 */
export function ImportDialog({
  id,
  maxGuests,
  onClose,
  onImported,
}: {
  id: string;
  maxGuests: number;
  onClose: () => void;
  onImported: (message: string) => void;
}) {
  const { t, fmt, plural, number } = useUi();
  const g = t.guests;
  const im = g.import;
  const { toast } = useToast();
  const router = useRouter();
  const [, startRefresh] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'reading' | 'importing'>('idle');
  const [limit, setLimit] = useState<number | null>(null);
  /** the batches that went in before the plan's limit stopped the rest */
  const [partial, setPartial] = useState<{ summary: string; left: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  // the limit's message is at the end of the dialog: on a phone it would be below the fold
  useEffect(() => {
    if (limit !== null) result.current?.scrollIntoView?.({ block: 'nearest' });
  }, [limit]);

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setLimit(null);
    setPartial(null);
    setPreview(null);
    setFileName(file.name);
    setState('reading');
    try {
      const result = readGuestRows(await readSheet(file));
      if (!result.guests.length && !result.issues.length) setError(im.emptyFile);
      setPreview(result);
    } catch (err) {
      setError(err instanceof Error && err.message === 'old_excel' ? im.oldExcel : im.badFile);
    } finally {
      setState('idle');
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void read(e.dataTransfer.files[0]);
  };

  const submit = async () => {
    if (!preview?.guests.length) return;
    setState('importing');
    let added = 0;
    let updated = 0;
    for (let i = 0; i < preview.guests.length; i += BATCH) {
      const res = await hostApi<{ added: number; updated: number; code?: string; max?: number }>(
        `/api/invitations/${id}/guests`,
        { method: 'POST', body: { guests: preview.guests.slice(i, i + BATCH) } },
      );
      if (res.status === 401) return window.location.assign(loginUrl());
      if (res.status === 402) {
        setLimit(res.body?.max ?? maxGuests);
        setState('idle');
        if (added + updated) {
          setPartial({ summary: summary(added, updated), left: preview.guests.length - i });
          startRefresh(() => router.refresh());
        }
        return;
      }
      if (!res.ok || !res.body) {
        setState('idle');
        toast({ title: g.toast.error, variant: 'danger' });
        return;
      }
      added += res.body.added;
      updated += res.body.updated;
    }
    setState('idle');
    onImported(summary(added, updated));
  };

  const summary = (added: number, updated: number) => {
    const done = fmt(im.done, {
      added: plural(im.added, added, { n: number(added) }),
      updated: plural(im.updated, updated, { n: number(updated) }),
    });
    const truncated = preview?.truncated ?? 0;
    return truncated
      ? plural(im.doneTruncated, truncated, { done, n: number(truncated), max: number(MAX_IMPORT_ROWS) })
      : done;
  };

  const mappingLabels = preview
    ? (Object.entries(preview.mapping) as [ColumnKey, number][])
        .sort((a, b) => a[1] - b[1])
        .map(([key]) => im.columns[key])
    : [];
  const count = preview?.guests.length ?? 0;
  const issueRows = preview ? issuesByRow(preview.issues) : [];
  const landlines = preview?.guests.filter((x) => x.phone && !whatsappCapable(x.phone)).length ?? 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && state !== 'importing' && onClose()}
      keepOnOutside
      title={im.title}
      description={im.formats}
      closeLabel={t.common.close}
      className="max-w-[640px]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={state === 'importing'}>
            {partial ? t.common.close : t.common.cancel}
          </Button>
          <Button onClick={() => void submit()} disabled={!count || state !== 'idle' || limit !== null}>
            {state === 'importing' ? im.importing : plural(im.confirm, count, { n: number(count) })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex cursor-pointer flex-col items-center gap-2 rounded-card border-2 border-dashed px-4 py-7 text-center transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus ${
            dragging ? 'border-brand bg-brand-soft' : 'border-line bg-canvas hover:border-brand-line'
          }`}
        >
          <span className="grid size-11 place-items-center rounded-full bg-brand-soft text-brand">
            {state === 'reading' ? (
              <FileSpreadsheet aria-hidden className="size-5 animate-pulse" />
            ) : (
              <Upload aria-hidden className="size-5" />
            )}
          </span>
          <span className="text-[14px] font-semibold">{state === 'reading' ? im.reading : im.drop}</span>
          {fileName ? (
            <span className="text-[12px] text-muted" dir="auto">
              {fileName}
            </span>
          ) : null}
          <input
            ref={input}
            type="file"
            accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            className="sr-only"
            data-testid="guest-file"
            onChange={(e) => {
              void read(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => downloadSample(g.sample, 'guests-sample.csv')}
          className="inline-flex items-center gap-1.5 self-start text-[13px] font-semibold text-brand-deep hover:underline"
        >
          <Download aria-hidden className="size-4" />
          {g.actions.sample}
        </button>

        <GuestsNote kind="import" />

        {error ? (
          <p role="alert" className="rounded-card bg-danger-bg px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        ) : null}

        {preview && count ? (
          <div className="flex flex-col gap-3" data-testid="import-preview">
            <p className="flex items-center gap-2 text-[15px] font-bold">
              <CheckCircle2 aria-hidden className="size-5 text-success" />
              {plural(im.found, count, { n: number(count) })}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
              <span className="text-muted">{preview.header ? im.mapping : im.noHeader}:</span>
              {mappingLabels.map((label) => (
                <span key={label} className="rounded-full bg-subtle px-2 py-0.5 font-medium">
                  {label}
                </span>
              ))}
            </div>
            <div className="overflow-hidden rounded-card border border-line">
              <table className="w-full text-[13px]">
                <tbody>
                  {preview.guests.slice(0, 5).map((guest, i) => (
                    <tr key={i} className="border-b border-line last:border-0">
                      <td className="px-3 py-2 font-medium">
                        <bdi>{guest.name}</bdi>
                      </td>
                      <td className="px-3 py-2 text-muted" dir="ltr">
                        {guestPhone(guest.phone) || '—'}
                      </td>
                      <td className="px-3 py-2 text-muted max-sm:hidden" dir="ltr">
                        {guest.email ?? ''}
                      </td>
                      {preview.mapping.language !== undefined ? (
                        <td className="px-3 py-2 text-muted" lang={guest.language ?? undefined}>
                          {guest.language ? nativeName(guest.language) : ''}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[12px] text-muted">{im.replaceHint}</p>
          </div>
        ) : null}

        {issueRows.length ? (
          <div className="rounded-card border border-warning-line bg-warning-bg px-3 py-2.5 text-[13px]">
            <p className="flex items-center gap-2 font-semibold text-warning">
              <AlertTriangle aria-hidden className="size-4" />
              {plural(im.issues, issueRows.length, { n: number(issueRows.length) })}
            </p>
            <ul className="mt-1.5 flex flex-col gap-0.5 text-ink">
              {issueRows.slice(0, SHOWN_ISSUES).map(({ row, issues }) => (
                <li key={row}>
                  <span className="font-medium">{fmt(im.row, { n: row })}</span> —{' '}
                  {issues.map((issue, k) => (
                    <Fragment key={issue.code}>
                      {k ? ' · ' : null}
                      {im.issueCodes[issue.code]}
                      {/* (the space outside the value's own direction: an English value doesn't take it to its far end) */}
                      {issue.value ? (
                        <>
                          {' '}
                          <bdi className="text-muted">({issue.value})</bdi>
                        </>
                      ) : null}
                    </Fragment>
                  ))}
                </li>
              ))}
              {issueRows.length > SHOWN_ISSUES ? (
                <li className="text-muted">
                  {plural(im.more, issueRows.length - SHOWN_ISSUES, {
                    n: number(issueRows.length - SHOWN_ISSUES),
                  })}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        {preview?.truncated ? (
          <p
            role="status"
            className="flex items-start gap-2 rounded-card border border-warning-line bg-warning-bg px-3 py-2.5 text-[13px] text-warning"
          >
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
            {fmt(im.truncated, { n: number(preview.truncated), max: number(MAX_IMPORT_ROWS) })}
          </p>
        ) : null}

        {landlines ? (
          <p className="flex items-start gap-2 rounded-card bg-info-bg px-3 py-2.5 text-[13px] text-ink">
            <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
            {plural(im.landlines, landlines, { n: number(landlines) })}
          </p>
        ) : null}

        {limit !== null ? (
          <div ref={result} className="flex flex-col gap-2" data-testid="import-limit">
            {partial ? (
              <p
                role="status"
                className="flex items-start gap-2 rounded-card bg-success-bg px-3 py-2.5 text-[13px] text-success"
              >
                <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0" />
                {partial.summary}
              </p>
            ) : null}
            <p role="alert" className="rounded-card bg-danger-bg px-3 py-2 text-[13px] text-danger">
              {partial
                ? plural(im.leftOut, partial.left, { n: number(partial.left), max: number(limit) })
                : fmt(im.limit, { max: number(limit) })}{' '}
              <Link href="/app/billing" className="font-semibold underline">
                {im.upgrade}
              </Link>
            </p>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
