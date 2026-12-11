import type { ReactNode } from "react";

/**
 * The band an artifact list's summary cards sit in: inset to the list's
 * gutter and pinned while the results scroll sideways. The summary rail
 * scrolls independently without widening the surrounding results band. Above
 * a board the board's own 16px inset is the gap, so the band adds none
 * (ISS-14524).
 */
export function ArtifactSummaryBand({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <div className="sticky left-0 min-w-0 max-w-full overflow-hidden px-4 pt-4 pb-3 [contain:paint] has-[+[data-artifact-board]]:pb-0">
      {children}
    </div>
  );
}
