import type { RequestAttribution } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import type { CaptureGraph } from "./graph-model.ts";
import type { Ledger, LedgerRequest } from "./ledger.ts";
import { Harness, UsageSource } from "./model.ts";
import { artifactRecipient, Remainder } from "./recipient.ts";
import type { ArtifactClue } from "./request-clues.ts";
import { requestWindows } from "./request-windows.ts";
import { ruleSwitches } from "./rules/disputed.ts";

export type CaptureIdentity = {
  basename: string;
  session: string;
  thread: string;
};

export const modelVersion = 1;
export const ruleSet = "guarded-evidence-v1";

export type ResultRow = ReturnType<typeof resultRow>;

export function rowCoordinates(
  graph: CaptureGraph,
  identity: CaptureIdentity,
  candidates?: (request: LedgerRequest) => ArtifactClue[] | undefined
): (attribution: RequestAttribution) => ResultRow {
  const windows = new Map(
    requestWindows(graph).map((window) => [window.id, window])
  );
  return (attribution) => {
    const { request } = attribution;
    const { first, anchor } = windows.get(request.id) ?? {
      first: request.firstLine,
    };
    const clues =
      candidates &&
      attribution.allocations.some(
        ({ recipient }) => recipient.kind === Remainder.Unknown
      )
        ? candidates(request)
        : undefined;
    return resultRow(attribution, graph.ledger, identity, first, anchor, clues);
  };
}

function resultRow(
  attribution: RequestAttribution,
  ledger: Ledger,
  identity: CaptureIdentity,
  start: number,
  anchor: number | undefined,
  clues: ArtifactClue[] | undefined
) {
  const { request, allocations } = attribution;
  const thread = ledger.threads[0];
  return {
    study: "attribution-engine",
    score_kind: "model_request_span",
    model_version: modelVersion,
    rule_set: ruleSet,
    harness: ledger.harness,
    session_id: identity.thread,
    root_session_id: identity.session,
    coordinates: {
      basis: coordinateBasis(ledger.harness, request.source),
      basename: identity.basename,
      record_range_1_based: [start, request.lastLine],
      usage_records_1_based: [request.firstLine, request.lastLine],
      usage_record_key: usageRecordKey(ledger.harness, request),
      request_anchor_1_based: anchor,
      observed_usage_rows: 1,
      usage_lines: request.usageLines,
      parent_session_id: thread?.parentId,
      thread_id: identity.thread,
      spans_1_based_inclusive: [[start, request.lastLine]],
    },
    predicted_destination: allocations.map(({ recipient }) => {
      const artifact = artifactRecipient(recipient);
      return artifact ? printArtifact(artifact) : recipient.kind;
    }),
    time: request.time,
    timestamp_source: request.timeSource,
    utc_day: request.day,
    request_id: request.id,
    owner_request_id: request.ownerId,
    process: request.process,
    model: request.model,
    pricing_tier: request.tier,
    speed: request.speed,
    service_tier: request.serviceTier,
    full_prompt_tokens: request.fullPromptTokens,
    reasoning_output_tokens: request.reasoningOutputTokens,
    units: request.units,
    parts: request.parts,
    carry_reason: request.carryReason,
    rebuild: request.rebuild && {
      ...request.rebuild,
      allocations: attribution.rebuildAllocations,
    },
    unfamiliar_measured_units: request.unfamiliarUnits,
    unledgered_cache_read_tokens: request.unledgeredCacheRead,
    candidate_evidence: clues,
    allocations,
    q82_receiptless_admission: ruleSwitches.receiptlessAdmission,
  };
}

function coordinateBasis(harness: Harness, source: UsageSource): string {
  if (source === UsageSource.Advisor) {
    return "claude_advisor_usage";
  }
  if (harness === Harness.Claude) {
    return "claude_message_usage";
  }
  return source === UsageSource.Response
    ? "codex_response_usage"
    : "codex_token_count_delta";
}

function usageRecordKey(harness: Harness, request: LedgerRequest): string {
  if (request.source === UsageSource.Counter) {
    return String(request.firstLine);
  }
  if (
    harness === Harness.Claude &&
    request.requestLogId &&
    request.source !== UsageSource.Advisor
  ) {
    return `${request.id}|${request.requestLogId}`;
  }
  return request.id;
}

export function printArtifact(
  artifact: NonNullable<ReturnType<typeof artifactRecipient>>
): string {
  return artifact.repo && artifact.kind === ArtifactKind.PullRequest
    ? `${artifact.repo}#${artifact.id}`
    : artifact.id;
}
