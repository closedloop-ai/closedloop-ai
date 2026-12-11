import { readAgentComponentFindingsFunnel } from "@repo/api/src/types/agent-component-findings-funnel";
import {
  type AgentComponentFindingsCarriedRate,
  type AgentComponentFindingsPrecision,
  type AgentComponentInvocationSpend,
  type AgentComponentRefutedFindingWaste,
  type AgentComponentRefutedFindingWasteEntry,
  agentComponentFindingsCarriedRate,
  agentComponentFindingsPrecision,
  agentComponentRefutedFindingWaste,
} from "@repo/api/src/types/agent-component-findings-ratios";
import {
  CodeReviewComponentAssociation,
  type CodeReviewMatchedReviewerFunnel,
  CodeReviewReviewerAttribution,
  type CodeReviewReviewerFunnel,
} from "./findings-funnel-attribution.ts";
import type { CodeReviewFindingsIngest } from "./findings-funnel-ingest.ts";

export type CodeReviewInvocationSpendQuery = {
  runId: string;
  reviewerId: string;
  componentKey: string | null;
};

export type CodeReviewFindingsRatioSources = {
  resolveSpend?: (
    query: CodeReviewInvocationSpendQuery
  ) => AgentComponentInvocationSpend | undefined;
  resolveFindingsCarried?: (
    query: CodeReviewInvocationSpendQuery
  ) => number | undefined;
};

export type CodeReviewProducerRatios = {
  runId: string;
  reviewerId: string;
  attribution: CodeReviewReviewerAttribution;
  componentKey: string | null;
  association: CodeReviewComponentAssociation | null;
  precision: AgentComponentFindingsPrecision;
  carriedRate: AgentComponentFindingsCarriedRate;
  fullyAdjudicated: boolean;
};

export type CodeReviewFindingsRatios = {
  producers: readonly CodeReviewProducerRatios[];
  waste: AgentComponentRefutedFindingWaste;
  deterministicProducers: number;
  unmatchedProducers: number;
  ambiguousProducers: number;
  unreadableRuns: number;
  countCappedRuns: number;
  findingsPresentInCappedRuns: number;
  unattributedFindings: number;
  fullyAdjudicated: boolean;
};

function producerRatios(
  runId: string,
  entry: CodeReviewReviewerFunnel,
  attribution: CodeReviewReviewerAttribution,
  componentKey: string | null,
  association: CodeReviewComponentAssociation | null,
  sources: CodeReviewFindingsRatioSources
): CodeReviewProducerRatios {
  const reading = readAgentComponentFindingsFunnel(entry.funnel);
  const query: CodeReviewInvocationSpendQuery = {
    runId,
    reviewerId: entry.reviewerId,
    componentKey,
  };
  return {
    runId,
    reviewerId: entry.reviewerId,
    attribution,
    componentKey,
    association,
    precision: agentComponentFindingsPrecision(reading),
    carriedRate: agentComponentFindingsCarriedRate(
      reading,
      sources.resolveFindingsCarried?.(query)
    ),
    fullyAdjudicated: entry.unadjudicatedFindings === 0,
  };
}

function wasteEntry(
  runId: string,
  matched: CodeReviewMatchedReviewerFunnel,
  sources: CodeReviewFindingsRatioSources
): AgentComponentRefutedFindingWasteEntry {
  return {
    funnel: readAgentComponentFindingsFunnel(matched.funnel),
    spend: sources.resolveSpend?.({
      runId,
      reviewerId: matched.reviewerId,
      componentKey: matched.componentKey,
    }),
    fullyAdjudicated: matched.unadjudicatedFindings === 0,
  };
}

export function codeReviewFindingsRatios(
  ingest: CodeReviewFindingsIngest,
  sources: CodeReviewFindingsRatioSources = {}
): CodeReviewFindingsRatios {
  const producers: CodeReviewProducerRatios[] = [];
  const wasteEntries: AgentComponentRefutedFindingWasteEntry[] = [];
  let deterministicProducers = 0;
  let unmatchedProducers = 0;
  let ambiguousProducers = 0;
  for (const run of ingest.runs) {
    for (const matched of run.matched) {
      producers.push(
        producerRatios(
          run.runId,
          matched,
          CodeReviewReviewerAttribution.Matched,
          matched.componentKey,
          matched.association,
          sources
        )
      );
      if (matched.association !== CodeReviewComponentAssociation.Exact) {
        ambiguousProducers += 1;
        continue;
      }
      wasteEntries.push(wasteEntry(run.runId, matched, sources));
    }
    for (const entry of run.deterministic) {
      deterministicProducers += 1;
      producers.push(
        producerRatios(
          run.runId,
          entry,
          CodeReviewReviewerAttribution.Deterministic,
          null,
          null,
          sources
        )
      );
    }
    for (const entry of run.unmatched) {
      unmatchedProducers += 1;
      producers.push(
        producerRatios(
          run.runId,
          entry,
          CodeReviewReviewerAttribution.Unmatched,
          null,
          null,
          sources
        )
      );
    }
  }
  return {
    producers,
    waste: agentComponentRefutedFindingWaste(wasteEntries),
    deterministicProducers,
    unmatchedProducers,
    ambiguousProducers,
    unreadableRuns: ingest.unreadableRuns.length,
    countCappedRuns: ingest.countCappedRuns.length,
    findingsPresentInCappedRuns: ingest.countCappedRuns.reduce(
      (total, run) => total + run.findingsPresent,
      0
    ),
    unattributedFindings: ingest.unattributedFindingCount,
    fullyAdjudicated: ingest.fullyAdjudicated,
  };
}
