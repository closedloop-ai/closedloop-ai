"use client";

import {
  costLabelIsFigure,
  deriveCostAvailability,
  formatCostLabel,
  getCostTooltip,
} from "@repo/app/agents/lib/cost-availability";
import {
  isSessionDetailDurationClockRelevant,
  resolveSessionDetailDurationEmptyReason,
  resolveSessionDetailDurationWindow,
} from "@repo/app/agents/lib/session-detail-duration-window";
import {
  type TimelinePeakBucket,
  TimelinePeakBucketFact,
} from "@repo/app/shared/components/timeline-peak-bucket-fact";
import { useCoarseNow } from "@repo/app/shared/hooks/use-coarse-now";
import { formatTokenCount } from "@repo/app/shared/lib/format-utils";
import {
  resolveSessionWallClockLabel,
  SESSION_DURATION_TICK_MS,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/design-system/components/ui/tooltip";
import type { ReactNode } from "react";
import { SESSION_TIMELINE_TOTAL_TOKENS_UNIT } from "./session-property-labels";

export function SessionTimelineSummary({
  peakBucket = null,
  session,
}: Readonly<{
  peakBucket?: TimelinePeakBucket | null;
  session: SessionTimelineSummarySession;
}>) {
  const now = useCoarseNow(
    SESSION_DURATION_TICK_MS,
    isSessionDetailDurationClockRelevant(session)
  );
  const durationWindow = resolveSessionDetailDurationWindow({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    now,
    startedAt: session.startedAt,
    status: session.status,
  });
  const durationEmptyReason = resolveSessionDetailDurationEmptyReason({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    now,
    startedAt: session.startedAt,
    status: session.status,
    window: durationWindow,
  });
  const durationLabel = resolveSessionWallClockLabel(
    session.startedAt ?? null,
    durationWindow,
    now.getTime()
  );
  const costAvailability = deriveCostAvailability(session);
  const costTooltip = getCostTooltip(costAvailability);
  const costUnavailable = !costLabelIsFigure(costAvailability);
  const totalTokens = sumSessionTokens(session);

  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-muted-foreground text-xs">
      <SummaryFact
        tooltip={costTooltip}
        unit="cost"
        value={
          costUnavailable ? (
            <GridEmptyValue />
          ) : (
            formatCostLabel(costAvailability, session.estimatedCost)
          )
        }
      />
      {peakBucket == null ? null : (
        <TimelinePeakBucketFact
          costUsd={peakBucket.costUsd}
          explainsFullSession
          scale={peakBucket.scale}
        />
      )}
      <SummaryFact
        tooltip={resolveTokensTooltip(totalTokens)}
        unit={SESSION_TIMELINE_TOTAL_TOKENS_UNIT}
        value={
          totalTokens == null || totalTokens === 0 ? (
            <GridEmptyValue />
          ) : (
            formatTokenCount(totalTokens)
          )
        }
      />
      <SummaryFact
        tooltip={durationEmptyReason}
        unit="elapsed"
        value={durationLabel ?? <GridEmptyValue />}
      />
    </div>
  );
}

function SummaryFact({
  tooltip,
  unit,
  value,
}: Readonly<{
  tooltip: string | null;
  unit: string;
  value: ReactNode;
}>) {
  const body = (
    <>
      <b className="font-semibold text-foreground tabular-nums">{value}</b>
      {` ${unit}`}
    </>
  );
  if (tooltip == null) {
    return <span className="whitespace-nowrap">{body}</span>;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          className={`cursor-default whitespace-nowrap rounded-sm ${CHIP_FOCUS_RING_CLASS}`}
          type="button"
        >
          {body}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs break-words">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

function sumSessionTokens(
  session: SessionTimelineSummarySession
): number | null {
  const total =
    session.inputTokens +
    session.outputTokens +
    (session.cacheReadTokens ?? 0) +
    (session.cacheWriteTokens ?? 0);
  if (!Number.isFinite(total) || total < 0) {
    return null;
  }
  return total;
}

function resolveTokensTooltip(totalTokens: number | null): string | null {
  if (totalTokens == null) {
    return TOKENS_UNTRUSTWORTHY_TITLE;
  }
  if (totalTokens > 0) {
    return null;
  }
  return TOKENS_UNAVAILABLE_TITLE;
}

const TOKENS_UNAVAILABLE_TITLE = "No token usage recorded for this session";
const TOKENS_UNTRUSTWORTHY_TITLE =
  "Token usage for this session could not be read";

export type SessionTimelineSummarySession = Readonly<{
  status?: string | null;
  startedAt?: Date | string | null;
  endedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  awaitingInputSince?: Date | string | null;
  estimatedCost: number | null;
  billingMode?: string | null;
  turns?: number | null;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  toolUseCount?: number;
  componentInvocationCount?: number;
  model?: string | null;
}>;
