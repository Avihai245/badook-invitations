import { Skeleton } from '@/components/app';

/**
 * While "New event" loads: shaped like the start wizard's first screen — full screen like it (the
 * app's bars step aside, its glow), the progress bar, the question and the event types' tiles.
 */
export function StartSkeleton() {
  return (
    <div className="start-bg min-h-dvh" data-fullscreen="" aria-busy="true" data-testid="start-skeleton">
      <div className="mx-auto max-w-[920px] px-4 pt-5 pb-22 sm:px-8 sm:pt-8 sm:pb-24">
        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <Skeleton shape="line" width={72} height={12} />
            <div className="mt-2 flex gap-1.5">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="flex-1" height={6} radius={999} />
              ))}
            </div>
          </div>
          <Skeleton shape="line" width={150} height={14} />
        </div>
        <div className="mt-8 sm:mt-12">
          <Skeleton shape="line" width={320} height={36} className="max-w-full" />
          <Skeleton shape="line" width={420} height={14} className="mt-3 max-w-full" />
          <div className="mt-7 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 10 }, (_, i) => (
              <Skeleton key={i} height={142} radius={22} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
