import { cn } from '@/components/app';

/**
 * The agent's mark: a four-point spark on the brand's gradient. `live`: it is working (a slow shimmer,
 * still where the host asked for less motion).
 */
export function AgentMark({
  size = 28,
  live = false,
  className,
}: {
  size?: number;
  live?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        'agent-mark relative inline-grid shrink-0 place-items-center rounded-full bg-linear-to-br from-brand to-brand-strong text-white shadow-[0_6px_16px_-6px_rgba(122,82,48,0.7)]',
        live && 'agent-mark-live',
        className,
      )}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 24 24" width={size * 0.58} height={size * 0.58} fill="currentColor">
        <path d="M12 2.5c.6 4.9 2.6 6.9 7.5 7.5-4.9.6-6.9 2.6-7.5 7.5-.6-4.9-2.6-6.9-7.5-7.5 4.9-.6 6.9-2.6 7.5-7.5Z" />
        <path
          d="M18.6 15.6c.25 1.9 1 2.65 2.9 2.9-1.9.25-2.65 1-2.9 2.9-.25-1.9-1-2.65-2.9-2.9 1.9-.25 2.65-1 2.9-2.9Z"
          opacity=".75"
        />
      </svg>
    </span>
  );
}
