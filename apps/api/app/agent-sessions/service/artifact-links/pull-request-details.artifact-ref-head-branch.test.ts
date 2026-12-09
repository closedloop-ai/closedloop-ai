import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prLinkUpserts } from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import {
  buildSyncedSession,
  SESSION_STARTED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  installPrDetailIngestDb,
  prDetailRef as prRef,
  syncPrDetailRefs,
} from "@/__tests__/support/agent-sessions/service.test-harness-pr-detail";
import { resolveSessionFreshnessGates } from "../field-regression-guards";
import { resolveSessionPullRequestEvidence } from "../persist-session-children";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const ENDED_AT_TIE = SESSION_STARTED_AT.toISOString();

function observedPrRef(
  overrides: Record<string, unknown> = {}
): SyncedArtifactRef {
  return prRef({
    method: ArtifactRefMethod.McpToolCall,
    relation: ArtifactRefRelation.Reviewed,
    ...overrides,
  });
}

function monitoredActivityOnlyPrRef(): SyncedArtifactRef {
  return observedPrRef({ monitoredActivityOnly: true });
}

function proseMentionPrRef(): SyncedArtifactRef {
  return {
    kind: ArtifactRefTargetKind.PullRequest,
    repositoryFullName: "acme/web",
    prNumber: 77,
    branchName: "feat/prose",
    method: ArtifactRefMethod.PrMentionInProse,
    relation: ArtifactRefRelation.Referenced,
    observedAt: "2026-05-20T17:00:00.000Z",
  } as SyncedArtifactRef;
}

function linkGateFor(session: SyncedAgentSession): {
  shouldUpdatePullRequestLinks: boolean;
  didPreservePullRequestsOnTie: boolean;
} {
  const evidence = resolveSessionPullRequestEvidence(session);
  const freshness = resolveSessionFreshnessGates({
    existingSessionUpdatedAt: SESSION_STARTED_AT,
    incomingSessionUpdatedAt: new Date(session.updatedAt),
    receivedAt: new Date("2026-05-20T18:30:00.000Z"),
    hasPullRequestBlobEvidence: evidence.hasBlobEvidence,
    hasPullRequestLinkEvidence: evidence.hasLinkEvidence,
    hasPullRequestBlobWrite: evidence.hasBlobWrite,
    hasPullRequestLinkWrite: evidence.hasLinkWrite,
    isPullRequestListPageZero: evidence.isPrListPageZero,
  });
  return {
    shouldUpdatePullRequestLinks: freshness.shouldUpdatePullRequestLinks,
    didPreservePullRequestsOnTie: freshness.didPreservePullRequestsOnTie,
  };
}

describe("PR head-branch materialization under a shut link gate", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("materializes for a paginated PR-list BASE part, which carries no PR lists at all", async () => {
    const m = installPrDetailIngestDb({ branches: [] });
    const overrides = {
      updatedAt: ENDED_AT_TIE,
      endedAt: ENDED_AT_TIE,
      chunk: { index: 0, total: 3 },
    } as Partial<SyncedAgentSession>;

    const gate = linkGateFor(
      buildSyncedSession({ ...overrides, artifactRefs: [observedPrRef()] })
    );
    expect(gate.shouldUpdatePullRequestLinks).toBe(false);

    await syncPrDetailRefs([observedPrRef()], undefined, overrides);

    expect(m.artifactCreate).toHaveBeenCalledTimes(1);
    expect(m.prCreateMany).toHaveBeenCalledTimes(1);
    expect(m.artifactLinkUpsert).not.toHaveBeenCalled();
    expect(prLinkUpserts(m.executeRaw)).toHaveLength(0);
  });

  it("shuts the gate for a session whose PR links are all prose mentions, shipping an EMPTY prRefs array, and strands nothing", async () => {
    const m = installPrDetailIngestDb({ branches: [] });
    const refs = [proseMentionPrRef()];
    const overrides = {
      updatedAt: ENDED_AT_TIE,
      endedAt: ENDED_AT_TIE,
      prRefs: [],
    } as Partial<SyncedAgentSession>;

    const gate = linkGateFor(
      buildSyncedSession({ ...overrides, artifactRefs: refs })
    );
    expect(gate.shouldUpdatePullRequestLinks).toBe(false);
    expect(gate.didPreservePullRequestsOnTie).toBe(true);
    expect(
      linkGateFor(
        buildSyncedSession({
          updatedAt: ENDED_AT_TIE,
          endedAt: ENDED_AT_TIE,
          artifactRefs: refs,
        })
      ).didPreservePullRequestsOnTie
    ).toBe(false);

    await syncPrDetailRefs(refs, undefined, overrides);

    expect(m.artifactCreate).not.toHaveBeenCalled();
    expect(m.prCreateMany).not.toHaveBeenCalled();
    expect(m.artifactLinkUpsert).not.toHaveBeenCalled();
    expect(prLinkUpserts(m.executeRaw)).toHaveLength(0);
  });

  it("shuts the gate for a monitored-activity-only ref, which the PR-detail lane never runs over", async () => {
    const m = installPrDetailIngestDb({ branches: [] });
    const refs = [monitoredActivityOnlyPrRef()];
    const overrides = {
      updatedAt: ENDED_AT_TIE,
      endedAt: ENDED_AT_TIE,
    } as Partial<SyncedAgentSession>;

    const gate = linkGateFor(
      buildSyncedSession({ ...overrides, artifactRefs: refs })
    );
    expect(gate.shouldUpdatePullRequestLinks).toBe(false);

    await syncPrDetailRefs(refs, undefined, overrides);

    expect(m.artifactCreate).not.toHaveBeenCalled();
    expect(m.prCreateMany).not.toHaveBeenCalled();
    expect(m.artifactLinkUpsert).not.toHaveBeenCalled();
    expect(prLinkUpserts(m.executeRaw)).toHaveLength(0);
  });
});
