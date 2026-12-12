'use client';

import { WandSparkles } from 'lucide-react';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { openAssistDialog } from './events';

/**
 * The one way into "write what to change" (AssistDialog): a line that looks like the field it opens,
 * so it reads as "write here". A phone has it under the top bar, over the form and the page alike; a
 * wide screen at the top of the form's column (EditorShell, FormPanel) — one of the two at a time.
 */
export function AssistBar({ className }: { className?: string }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      onClick={openAssistDialog}
      data-testid="assist-bar"
      className={cn(
        'flex h-11 w-full items-center gap-2 rounded-btn border border-brand-line bg-surface px-3 text-start text-[14px] text-muted shadow-sm transition-colors hover:border-brand hover:text-ink',
        className,
      )}
    >
      <WandSparkles aria-hidden size={17} strokeWidth={1.75} className="shrink-0 text-brand" />
      <span className="min-w-0 flex-1 truncate">{t.editor.assist.bar}</span>
    </button>
  );
}
