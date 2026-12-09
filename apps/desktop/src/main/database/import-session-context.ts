import {
  type ActivitySegmentRecord,
  classifyActivitySegments,
} from "../collectors/parsing/activity-segment-classifier.js";
import { extractArtifactRefs } from "../collectors/parsing/artifact-ref-extractor.js";
import type { ArtifactRefRecord } from "../collectors/parsing/artifact-ref-record.js";
import type { Harness, NormalizedSession } from "../collectors/types.js";
import type { ParsePolicy } from "../parse-policy/parse-policy.js";
import type { PullRequestPreservedFields } from "../pull-requests/pr-store.js";
import { RECENT_ACTIVITY_MS } from "./db-constants.js";
import { buildImportMetadata } from "./import-metadata-builders.js";
import type { createSqliteTokenUsageStore } from "./read-stores.js";
import type {
  OwnerStampedSession,
  SessionIdentityProvider,
} from "./session-owner-identity.js";
import { monitoredActivityOnlyMetadata } from "./synced-monitored-session-activity.js";
import type { TokenEventRecord } from "./token-event-contract.js";
import { mainAgentId } from "./write-core-main-agent-spine.js";
import { collectCreatedPullRequestHeadBranches } from "./write-core-pull-requests.js";

export type ImportSessionWriteDeps = {
  detectBillingMode: (harness: string, model?: string | null) => string;
  getUserIdentity?: SessionIdentityProvider;
  supportsRowDigest?: () => Promise<boolean>;
  log: (message: string) => void;
};

export type ImportSessionContext = {
  session: NormalizedSession & OwnerStampedSession;
  harness: Harness;
  now: string;
  parsePolicy: ParsePolicy;
  recentlyActive: boolean;
  mainId: string;
  tokenSeries: NormalizedSession["tokenSeries"];
  earliestTokenTs: string | null;
  tokenEventsRecords: TokenEventRecord[];
  activitySegments: ActivitySegmentRecord[];
  sessionMetadata: string;
  linkedArtifactRefs: ArtifactRefRecord[];
  createdPrHeadBranches: Map<string, string | null>;
  pullRequestPreserved: ReadonlyMap<string, PullRequestPreservedFields>;
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>;
  detectBillingMode: (harness: string, model?: string | null) => string;
  getUserIdentity?: SessionIdentityProvider;
  log: (message: string) => void;
};

export function buildImportSessionContext(
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>,
  deps: ImportSessionWriteDeps,
  session: NormalizedSession & OwnerStampedSession,
  harness: Harness,
  now: string,
  parsePolicy: ParsePolicy,
  pullRequestPreserved?: ReadonlyMap<string, PullRequestPreservedFields>
): ImportSessionContext {
  const nowMs = Date.parse(now);
  const recentlyActive =
    session.fileModifiedAt != null &&
    Number.isFinite(session.fileModifiedAt) &&
    (Number.isNaN(nowMs) ? Date.now() : nowMs) - session.fileModifiedAt <
      RECENT_ACTIVITY_MS;
  const mainId = mainAgentId(session.sessionId);
  const tokenSeries = session.tokenSeries ?? [];
  const earliestTokenTs =
    tokenSeries.length > 0
      ? tokenSeries.reduce(
          (min, r) => (r.timestamp < min ? r.timestamp : min),
          tokenSeries[0].timestamp
        )
      : session.startedAt;
  const tokenEventsRecords: TokenEventRecord[] =
    tokenSeries.length > 0
      ? tokenSeries
      : Object.entries(session.tokensByModel ?? {}).map(([model, counts]) => ({
          timestamp: session.startedAt ?? now,
          model,
          input: counts.input,
          output: counts.output,
          cacheRead: counts.cacheRead,
          cacheWrite: counts.cacheWrite,
          ...(counts.cacheWriteTtl
            ? { cacheWriteTtl: { ...counts.cacheWriteTtl } }
            : {}),
        }));
  const artifactRefs = extractArtifactRefs(session, now);
  const sessionMetadata = buildImportMetadata(
    session,
    harness,
    monitoredActivityOnlyMetadata(artifactRefs)
  );
  const linkedArtifactRefs = artifactRefs.filter(
    (ref) => !ref.monitoredActivityOnly
  );
  const activitySegments = classifyActivitySegments(session, harness);
  const createdPrHeadBranches =
    collectCreatedPullRequestHeadBranches(artifactRefs);
  return {
    session,
    harness,
    now,
    parsePolicy,
    recentlyActive,
    mainId,
    tokenSeries,
    earliestTokenTs,
    tokenEventsRecords,
    activitySegments,
    sessionMetadata,
    linkedArtifactRefs,
    createdPrHeadBranches,
    pullRequestPreserved:
      pullRequestPreserved ?? new Map<string, PullRequestPreservedFields>(),
    tokenUsage,
    detectBillingMode: deps.detectBillingMode,
    getUserIdentity: deps.getUserIdentity,
    log: deps.log,
  };
}
