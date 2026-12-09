import { Skeleton } from "@repo/design-system/components/ui/skeleton";

export function SessionLimitsLoading() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-2"
      data-testid="session-limits-loading"
      role="status"
    >
      <span className="sr-only">Loading session limits</span>
      {["current-session", "current-week"].map((slot) => (
        <div className="flex flex-col gap-1" key={slot}>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-2 w-full" />
          <Skeleton className="h-3 w-16" />
        </div>
      ))}
    </div>
  );
}
