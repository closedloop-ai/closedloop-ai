"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  isSessionDetailDurationClockRelevant,
  resolveSessionDetailDurationEmptyReason,
  resolveSessionDetailDurationWindow,
} from "@repo/app/agents/lib/session-detail-duration-window";
import { useCoarseNow } from "@repo/app/shared/hooks/use-coarse-now";
import {
  resolveSessionWallClockLabel,
  SESSION_DURATION_TICK_MS,
} from "@repo/app/shared/lib/session-trace/timeline-duration";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import {
  joinPropertySentences,
  resolveMetricProvenanceNote,
  SessionProvenanceMetric,
} from "../session-metric-provenance";

export function useSessionDurationValue({
  session,
}: SessionDurationValueProps): SessionDurationValueState {
  const now = useCoarseNow(
    SESSION_DURATION_TICK_MS,
    isSessionDetailDurationClockRelevant(session)
  );
  const window = resolveSessionDetailDurationWindow({
    awaitingInputSince: session.awaitingInputSince,
    endedAt: session.endedAt,
    lastActivityAt: session.lastActivityAt,
    now,
    startedAt: session.startedAt,
    status: session.status,
  });
  const wallClock = resolveSessionWallClockLabel(
    session.startedAt ?? null,
    window,
    now.getTime()
  );
  const explanation = joinPropertySentences(
    resolveSessionDetailDurationEmptyReason({
      awaitingInputSince: session.awaitingInputSince,
      endedAt: session.endedAt,
      lastActivityAt: session.lastActivityAt,
      now,
      startedAt: session.startedAt,
      status: session.status,
      window,
    }),
    resolveMetricProvenanceNote({
      disclosureEnabled: true,
      evidenceCoverage: session.evidenceCoverage,
      metric: SessionProvenanceMetric.Duration,
      valueIsSourceBacked: wallClock !== null,
    })
  );
  return { explanation, wallClock };
}

export function SessionDurationValue(props: SessionDurationValueProps) {
  const { wallClock } = useSessionDurationValue(props);
  return wallClock ?? <GridEmptyValue />;
}

export type SessionDurationValueProps = Readonly<{
  session: SessionDurationValueSession;
}>;

export type SessionDurationValueState = Readonly<{
  explanation: string | undefined;
  wallClock: string | null;
}>;

export type SessionDurationValueSession = Readonly<{
  status?: string | null;
  startedAt?: Date | string | null;
  endedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  awaitingInputSince?: Date | string | null;
  evidenceCoverage?: AgentSessionDetail["evidenceCoverage"];
}>;
