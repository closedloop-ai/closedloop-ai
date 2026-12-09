"use client";

import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  costLabelIsFigure,
  deriveCostAvailability,
  hasRecordedTokenUsage,
} from "@repo/app/agents/lib/cost-availability";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { TRACE_PREFIX_COUNTED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import {
  joinPropertySentences,
  resolveMetricProvenanceNote,
  SessionProvenanceMetric,
} from "./session-metric-provenance";
import {
  SESSION_COST_POPULATION_NOTE,
  SESSION_TOKENS_POPULATION_NOTE,
  SESSION_TURNS_POPULATION_NOTE,
} from "./session-population-notes";

function sessionWorkCounts(
  session: AgentSessionDetail,
  populationNote?: string
) {
  const turns = session.turns ?? session.turnItems?.length ?? null;
  const prefixCounted = [
    session.eventsTruncated && turns != null && session.turns == null
      ? "turns"
      : null,
    session.steeringEpisodesTruncated && session.steeringEpisodes != null
      ? "steering episodes"
      : null,
  ].filter((name): name is string => name !== null);

  return {
    turns,
    steeringEpisodes: session.steeringEpisodes,
    turnExplanation: joinPropertySentences(
      turns == null ? notRecordedSentence(["turns"]) : undefined,
      prefixCountedSentence(prefixCounted.filter((name) => name === "turns")),
      populationNote
    ),
    steerExplanation: joinPropertySentences(
      session.steeringEpisodes == null
        ? notRecordedSentence(["steering episodes"])
        : undefined,
      prefixCountedSentence(
        prefixCounted.filter((name) => name === "steering episodes")
      )
    ),
  };
}

function countersSentence(
  counters: readonly string[],
  predicate: string
): string | undefined {
  if (counters.length === 0) {
    return undefined;
  }
  const subject = new Intl.ListFormat("en", {
    style: "long",
    type: "conjunction",
  }).format(counters);
  return `${subject.charAt(0).toUpperCase()}${subject.slice(1)} ${predicate}`;
}

function prefixCountedSentence(counted: readonly string[]): string | undefined {
  return countersSentence(counted, `were ${TRACE_PREFIX_COUNTED_NOTE}`);
}

function sessionTokenEvidence(
  session: AgentSessionDetail,
  populationNote?: string
) {
  const recordedUsage = hasRecordedTokenUsage({
    inputTokens: session.tokensIn,
    outputTokens: session.tokensOut,
    cacheReadTokens: session.cache,
    cacheWriteTokens: session.cacheWrite,
  });
  const missing = [
    session.tokensIn == null ? "input tokens" : null,
    session.tokensOut == null ? "output tokens" : null,
    session.cache == null ? "cache reads" : null,
    session.cacheWrite == null ? "cache writes" : null,
  ].filter((name): name is string => name !== null);
  return {
    recordedUsage,
    explanation: joinPropertySentences(
      recordedUsage
        ? notRecordedSentence(missing)
        : "Token counts were not recorded for this session",
      recordedUsage ? populationNote : undefined,
      resolveMetricProvenanceNote({
        disclosureEnabled: true,
        evidenceCoverage: session.evidenceCoverage,
        metric: SessionProvenanceMetric.Tokens,
        valueIsSourceBacked: recordedUsage,
      })
    ),
  };
}

function sessionCostExplanation(
  session: AgentSessionDetail,
  populationNote?: string
) {
  const isFigure = costLabelIsFigure(deriveCostAvailability(session));
  return joinPropertySentences(
    isFigure ? populationNote : undefined,
    resolveMetricProvenanceNote({
      disclosureEnabled: true,
      evidenceCoverage: session.evidenceCoverage,
      metric: SessionProvenanceMetric.Cost,
      valueIsSourceBacked: isFigure && hasRecordedTokenUsage(session),
    })
  );
}

function notRecordedSentence(missing: readonly string[]): string | undefined {
  return countersSentence(missing, "were not recorded for this session");
}

export function useSessionMetricEvidence(session: AgentSessionDetail) {
  const populationDisclosed = useFeatureFlagEnabledOptional(
    SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY
  );
  return {
    work: sessionWorkCounts(
      session,
      populationDisclosed && session.turns != null
        ? SESSION_TURNS_POPULATION_NOTE
        : undefined
    ),
    tokens: sessionTokenEvidence(
      session,
      populationDisclosed ? SESSION_TOKENS_POPULATION_NOTE : undefined
    ),
    cost: sessionCostExplanation(
      session,
      populationDisclosed ? SESSION_COST_POPULATION_NOTE : undefined
    ),
  };
}
