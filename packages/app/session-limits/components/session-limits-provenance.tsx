import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import {
  formatAbsoluteDateTime,
  formatFetchedAtLabel,
  formatSourceLabel,
  toDateTimeAttribute,
} from "../lib/format";
import { selectSessionLimitStaleCaveat } from "../lib/freshness";
import type { SessionLimits } from "../types";

export type SessionLimitsProvenanceProps = {
  limits: Pick<SessionLimits, "source" | "fetchedAt">;
  now?: Date;
  timeZone?: string;
};

export function SessionLimitsProvenance({
  limits,
  now,
  timeZone,
}: SessionLimitsProvenanceProps) {
  const fetchedLabel = formatFetchedAtLabel(limits.fetchedAt, now);

  if (!fetchedLabel) {
    return null;
  }

  const sourceLabel = formatSourceLabel(limits.source);
  const absolute = formatAbsoluteDateTime(limits.fetchedAt, timeZone);
  const dateTime = toDateTimeAttribute(limits.fetchedAt);
  const stale = selectSessionLimitStaleCaveat(limits.fetchedAt, now, timeZone);
  const body = stale ? (
    <time dateTime={stale.dateTime}>{stale.label}</time>
  ) : (
    <>
      {`Updated ${fetchedLabel}`}
      {absolute ? (
        <>
          {" ("}
          <time dateTime={dateTime ?? undefined}>{absolute}</time>
          {")"}
        </>
      ) : null}
    </>
  );

  return (
    <div
      className="flex items-center border-border border-t pt-3"
      data-testid="session-limits-provenance"
    >
      {sourceLabel ? (
        <Tooltip>
          <TooltipTrigger className="text-[11px] text-muted-foreground underline decoration-dotted underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1">
            {body}
          </TooltipTrigger>
          <TooltipContent>Source: {sourceLabel}</TooltipContent>
        </Tooltip>
      ) : (
        <span className="text-[11px] text-muted-foreground">{body}</span>
      )}
    </div>
  );
}
