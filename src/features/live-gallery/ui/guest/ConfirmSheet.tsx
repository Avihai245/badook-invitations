'use client';

import { useEffect, useRef } from 'react';
import { trapTab } from '../focus-trap';

/**
 * "Delete from the gallery?" — over the page, the story or the photo viewer. The top layer while it
 * is open: Escape cancels it (only it — not the story or the photo under it, which stay open), Tab goes
 * round its two buttons and never to the page or the viewer behind it, and the keys the viewer
 * underneath answers (the arrows, Space) wait. Closing gives the focus back to what opened it (the
 * viewer's "delete").
 */
export function ConfirmSheet({
  title,
  body,
  confirm,
  cancel,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  onConfirm(): void;
  onCancel(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  // the latest onCancel, for the key listener that stays put
  const cancelRef = useRef(onCancel);
  useEffect(() => {
    cancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    first.current?.focus();
    // first, on the way down (capture on the window), and kept from what is under it
    const onKey = (e: KeyboardEvent) => {
      trapTab(e, root.current);
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      e.preventDefault();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[95] grid items-end bg-black/40 p-3 sm:place-items-center"
      onClick={onCancel}
    >
      <div
        ref={root}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="gallery-confirm-title"
        aria-describedby="gallery-confirm-body"
        className="w-full max-w-[420px] rounded-[18px] bg-surface p-5 text-ink shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="gallery-confirm-title" className="text-[17px] font-bold">
          {title}
        </h2>
        <p id="gallery-confirm-body" className="mt-1 text-[14px] text-muted">
          {body}
        </p>
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            ref={first}
            type="button"
            onClick={onCancel}
            className="h-11 rounded-[10px] border border-line font-semibold"
          >
            {cancel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-11 rounded-[10px] bg-danger-strong font-semibold text-white"
          >
            {confirm}
          </button>
        </div>
      </div>
    </div>
  );
}
