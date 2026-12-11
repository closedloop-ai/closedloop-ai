import {
  Progress,
  ProgressTone,
} from "@repo/design-system/components/ui/progress";
import { cn } from "@repo/design-system/lib/utils";
import {
  formatAbsoluteDateTime,
  formatResetLabel,
  formatUsedLabel,
  toDateTimeAttribute,
} from "../lib/format";
import type { RateLimit } from "../types";

export type LimitBarProps = {
  title: string;
  limit: RateLimit;
  now?: Date;
  subtext?: string | null;
  showResetDateTime?: boolean;
  timeZone?: string;
  className?: string;
};

export function LimitBar({
  title,
  limit,
  now,
  subtext,
  showResetDateTime,
  timeZone,
  className,
}: LimitBarProps) {
  const usageUnknown = !Number.isFinite(limit.utilization);
  const used = formatUsedLabel(limit.utilization);
  const usedText = used ?? "Usage unknown";
  const reset = formatResetLabel(limit.resetsAt, now);
  const resetDateTime = toDateTimeAttribute(limit.resetsAt);
  const resetAbsolute = formatAbsoluteDateTime(limit.resetsAt, timeZone);
  const resetText =
    showResetDateTime && resetAbsolute ? `${reset} (${resetAbsolute})` : reset;

  return (
    <div
      className={cn("flex flex-col gap-1", className)}
      data-testid="limit-bar"
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-medium" title={title}>
          {title}
        </span>
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {usedText}
        </span>
      </div>
      <Progress
        aria-label={`${title}: ${usedText}`}
        paused={usageUnknown}
        tone={toneForUtilization(limit.utilization)}
        value={limit.utilization}
      />
      {subtext || reset ? (
        <span className="text-[11px] text-muted-foreground">
          {subtext}
          {subtext && reset ? " · " : null}
          {reset ? (
            <>
              {"Resets "}
              {resetDateTime ? (
                <time
                  dateTime={resetDateTime}
                  title={resetAbsolute ?? undefined}
                >
                  {resetText}
                </time>
              ) : (
                resetText
              )}
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

const WARNING_UTILIZATION = 75;
const DESTRUCTIVE_UTILIZATION = 90;

function toneForUtilization(utilization: number): ProgressTone {
  if (!Number.isFinite(utilization)) {
    return ProgressTone.Neutral;
  }
  if (utilization >= DESTRUCTIVE_UTILIZATION) {
    return ProgressTone.Destructive;
  }
  if (utilization >= WARNING_UTILIZATION) {
    return ProgressTone.Warning;
  }
  return ProgressTone.Neutral;
}
