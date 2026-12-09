import {
  type ReportActivity,
  type ReportArtifact,
  ReportCostBasis,
  type ReportData,
  ReportUsageGrain,
  Treatment,
} from "../../report-model";
import { REPORT_POLICY } from "../../report-policy";
import sourceSnapshot from "./report-source-snapshot.json";

// Authentic captured metadata only. Source queries were read-only; the source
// snapshot contains no prompt text, transcript content, tool inputs or secrets.
const snapshot: SourceSnapshot = sourceSnapshot;
const sessions = new Map(
  snapshot.sessions.map((session) => [session.id, session])
);
const relatedArtifactsBySession = new Map<string, string[]>();
for (const link of snapshot.sessionArtifactLinks) {
  const ids = relatedArtifactsBySession.get(link.session_id) ?? [];
  if (!ids.includes(link.artifact_id)) {
    ids.push(link.artifact_id);
  }
  relatedArtifactsBySession.set(link.session_id, ids);
}

export const reportFixture: ReportData = {
  dataLabel: "Captured Closedloop session subset",
  costBasis: ReportCostBasis.Estimated,
  usageGrain: ReportUsageGrain.RecordedUsageEvent,
  provenance: snapshot.provenance,
  asOf: snapshot.provenance.capturedAt,
  periodEnd: snapshot.provenance.capturedAt.slice(0, 10),
  windowEndAt: snapshot.provenance.capturedAt,
  ...REPORT_POLICY,
  projects: [],
  epics: [],
  tickets: [],
  milestones: [],
  activities: snapshot.usageEvents.map(recordedActivity),
  artifacts: snapshot.artifacts.map(recordedArtifact),
  sessionArtifactLinks: snapshot.sessionArtifactLinks.map((link) => ({
    id: link.id,
    sessionId: link.session_id,
    artifactId: link.artifact_id,
    status: link.status,
    method: link.method,
    relation: link.relation,
    observedAt: link.observed_at,
  })),
  activityClassifications: [],
  costAttributions: [],
  recognitionEvidence: [],
  financeReviews: [],
  mappings: [],
  sharedFees: [],
  prepaids: [],
};

export const unwiredReportFields = {
  projects:
    "Verified product project attribution is not present in this captured source.",
  epics: "Verified epic attribution is not present in this captured source.",
  tickets:
    "Observed session-level candidate issue mentions are preserved separately; per-turn ticket attribution is not established.",
  milestones:
    "Milestone records and attribution are not present in this captured source.",
  activityClassifications:
    "Local workflow phase inference is operational context, not a finance-approved accounting activity classification.",
  costAttributions:
    "Estimated token-event cost is present; provider invoices, contracts and finance cost-attribution records are not connected.",
  recognitionEvidence:
    "Project-stage prerequisites, funding, intended-use dates and finance approvals are not connected.",
  financeReviews:
    "No recorded finance decision was captured; review is a presentation state, not a fabricated FinanceReview row.",
  mappings: "Company chart-of-accounts mappings are not connected.",
  sharedFees: "Actual shared subscription charges were not captured.",
  prepaids: "Actual prepaid credit balances were not captured.",
};

function recordedActivity(event: SourceUsageEvent): ReportActivity {
  const session = sessions.get(event.session_id);
  if (!session) {
    throw new Error(
      `Captured usage event ${event.transport_id} has no source session`
    );
  }
  const timestamp = Date.parse(event.created_at);
  const phaseRows = snapshot.phaseSegments.filter(
    (segment) =>
      segment.session_id === event.session_id &&
      segment.start_ms <= timestamp &&
      timestamp < segment.end_ms
  );
  // Multiple overlapping segment inferences are not silently resolved to one
  // phase. The actual per-event usage and timestamp remain included unchanged.
  const phase = phaseRows.length === 1 ? phaseRows[0] : undefined;
  return {
    id: event.transport_id,
    turnId: event.transport_id,
    sourceEventId: event.transport_id,
    ...(event.sourceTurnId ? { sourceTurnId: event.sourceTurnId } : {}),
    ...(event.sourceTurnTimestamp
      ? { sourceTurnTimestamp: event.sourceTurnTimestamp }
      : {}),
    ...(event.sourceTurnKind
      ? {
          sourceTurnKind: event.sourceTurnKind,
          sourceTurnTimestampMeaning:
            event.sourceTurnKind === "Codex conversation turn context"
              ? "Source conversation turn-context start; actual consumption timestamp is usageTimestamp"
              : "Source assistant-message timestamp for the matched billable roundtrip",
        }
      : {}),
    ...(session.started_at
      ? { sourceSessionStartedAt: session.started_at }
      : {}),
    sourceUserId: session.user_id,
    repoFullName: session.repo_full_name,
    sessionId: session.id,
    projectId: null,
    epicId: null,
    ticketId: null,
    milestoneId: null,
    date: event.created_at.slice(0, 10),
    usageTimestamp: event.created_at,
    actor: session.user_id,
    model: event.model,
    provider: event.sourceProvider ?? "Not recorded",
    providerSource: event.sourceProvider
      ? "Source Codex session_meta.model_provider"
      : "Provider not separately recorded; model and harness are recorded",
    phase: phase?.phase ?? "Not classified",
    phaseSource: phase
      ? `Inferred session_activity_segments/${phase.id}; classifier version ${phase.version}`
      : "No unique source phase segment",
    ...(phase ? { phaseConfidence: phase.confidence } : {}),
    ...(phase?.work_item_ref ? { sourceWorkItemRef: phase.work_item_ref } : {}),
    activityCode: null,
    description: session.name_override ?? session.name ?? session.id,
    inputTokens: event.input_tokens,
    outputTokens: event.output_tokens,
    cachedTokens: event.cache_read_tokens,
    cacheWriteTokens: event.cache_write_tokens,
    sourceCostUsdEstimated: event.cost_usd_estimated,
    costCents: event.cost_usd_estimated * 100,
    costSource: event.cost_source,
    // Pending review is derived only for display because no finance review
    // exists. The financeReviews collection intentionally remains empty.
    treatment: Treatment.Review,
    rationale:
      "No finance treatment decision was captured. Estimated usage cost remains unreviewed.",
    evidence:
      "Recorded token-event usage and exact UTC timestamp. Source assistant-message or conversation-context IDs are retained only where an exact raw-source join was available. Session artifact relationships are observed candidates, not direct per-turn attribution.",
    reviewedBy: null,
    reviewedAt: null,
    artifactIds: [],
    relatedArtifactIds: relatedArtifactsBySession.get(session.id) ?? [],
    artifactLinkScope: "Observed session-level candidate relationship",
    billingId: null,
    arrangement: null,
  };
}

function recordedArtifact(artifact: SourceArtifact): ReportArtifact {
  let identity = artifact.slug ?? artifact.branch_name ?? artifact.id;
  if (artifact.kind === "pull_request" && artifact.pr_number !== null) {
    identity = `PR #${artifact.pr_number}`;
  }
  return {
    id: artifact.id,
    kind: artifact.kind,
    title: artifact.title ?? identity,
    sourceTitleAvailable: artifact.title !== null,
    ...(artifact.slug ? { key: artifact.slug } : {}),
    ...(artifact.url ? { url: artifact.url } : {}),
    sourceSystem: "Closedloop Desktop observed artifact cache",
    content: null,
    version: null,
    updatedAt: null,
    observedAt: artifact.last_seen_at,
    firstObservedAt: artifact.created_at,
  };
}

type SourceUsageEvent = {
  transport_id: string;
  session_id: string;
  model: string;
  created_at: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd_estimated: number;
  cost_source: string;
  sourceTurnKind?: string;
  sourceTurnId?: string;
  sourceTurnTimestamp?: string;
  sourceProvider?: string;
};
type SourceArtifact = {
  id: string;
  kind: string;
  slug: string | null;
  url: string | null;
  title: string | null;
  pr_number: number | null;
  branch_name: string | null;
  created_at: string;
  last_seen_at: string;
};
type SourceSnapshot = {
  provenance: NonNullable<ReportData["provenance"]>;
  sessions: {
    id: string;
    name: string | null;
    name_override: string | null;
    user_id: string;
    repo_full_name: string;
    started_at: string | null;
  }[];
  usageEvents: SourceUsageEvent[];
  artifacts: SourceArtifact[];
  phaseSegments: {
    id: string;
    session_id: string;
    phase: string;
    start_ms: number;
    end_ms: number;
    confidence: number;
    version: string | number;
    work_item_ref: string | null;
  }[];
  sessionArtifactLinks: {
    id: string;
    session_id: string;
    artifact_id: string;
    status: string;
    method: string;
    relation: string;
    observed_at: string;
  }[];
};
