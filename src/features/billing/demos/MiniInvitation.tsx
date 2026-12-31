import { cn } from '@/components/app';

/** A small invitation for the demos, in its own colors in every theme; `shown`: how many of its lines are there yet. */
export function MiniInvitation({
  opening,
  name,
  date,
  place,
  green = false,
  shown = 4,
}: {
  opening: string;
  name: string;
  date: string;
  place: string;
  green?: boolean;
  shown?: number;
}) {
  const line = (n: number, className: string, text: string) => (
    <span
      // a new text is a new line: it comes in again
      key={shown >= n ? text : `wait-${n}`}
      className={cn('block', className, shown >= n ? 'upsell-land' : 'w-2/3 rounded-full bg-white/15')}
    >
      <span className={shown >= n ? undefined : 'invisible'}>{text}</span>
    </span>
  );
  return (
    <div
      className={cn(
        'mx-auto grid h-[204px] w-[196px] sm:h-[264px] place-items-center rounded-[18px] p-2 text-center text-[#fbf1e4] shadow-lg transition-colors duration-700 motion-reduce:transition-none',
        green ? 'bg-[#24463a]' : 'bg-[#6b2230]',
      )}
    >
      <div className="flex size-full flex-col items-center justify-center gap-2 sm:gap-3 rounded-[12px] border border-[#e6c79c]/60 px-3">
        {line(1, 'text-[12px] leading-snug', opening)}
        {line(2, 'font-display text-[25px] leading-tight font-bold break-words max-w-full', name)}
        <span aria-hidden className="h-px w-12 bg-[#e6c79c]" />
        {line(3, 'text-[13px] font-semibold', date)}
        {line(4, 'text-[12px]', place)}
      </div>
    </div>
  );
}
