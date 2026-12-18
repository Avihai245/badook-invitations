import { Skeleton } from '@/components/app';

/** Shaped like the agent's screen: the top bar, the chat with its box, and (with an event) the canvas. */
export function AgentSkeleton({ canvas = false }: { canvas?: boolean }) {
  return (
    <div aria-busy="true" className="flex h-dvh flex-col bg-canvas">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-3">
        <Skeleton width={36} height={36} radius={18} />
        <Skeleton width={30} height={30} radius={15} />
        <Skeleton width={150} height={14} radius={6} />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mx-auto flex w-full max-w-[640px] flex-1 flex-col items-center justify-center gap-4 px-5">
            <Skeleton width={56} height={56} radius={28} />
            <Skeleton width={220} height={28} radius={8} />
            <Skeleton width="80%" height={12} radius={6} />
          </div>
          <div className="mx-auto w-full max-w-[720px] px-3 pb-4">
            <Skeleton height={52} radius={22} />
          </div>
        </div>
        {canvas ? (
          <div className="hidden w-[clamp(400px,42%,600px)] shrink-0 items-center justify-center border-s border-line bg-canvas-editor lg:flex">
            <Skeleton width={250} height={520} radius={40} className="bg-surface/80! shadow-lg" />
          </div>
        ) : null}
      </div>
    </div>
  );
}
