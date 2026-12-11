import { Harness } from "@repo/api/src/types/agent-component";
import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { LinkType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus } from "@repo/api/src/types/document";
import {
  OPERATION_EVIDENCE_EXTRACTOR_VERSION,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { requestKeyFor } from "@repo/lib/harness/request-key";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import { afterEach, describe, expect, it, vi } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  allocationIngestPayload,
  ingestedSessionId,
  readStoredAllocation,
  readStoredAllocationShares,
  sumShareTokens,
} from "@/__tests__/support/agent-sessions/attribution/allocation-ingest.test-fixtures";
import { GIT_PUSH_METHOD } from "@/__tests__/utils/branch-identity-sql-fixture";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS } from "@/app/cron/refresh-stale-allocations/service";
import { generateSlug } from "@/app/documents/document-utils";
import { agentSessionsService } from "../../service";
import { runAllocationBackfill } from "./allocation-backfill";
import { MICROS_PER_USD } from "./session-allocation-inputs";
import { drainDueSessionAllocationRecomputes } from "./session-allocation-recompute-drain";

vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(() =>
      Promise.resolve(true)
    ),
  })
);

const REPOSITORY = "acme/iss13131-branch-recipient";
const BRANCH = "feat/iss13131-branch-recipient";
const EXTERNAL_SESSION_ID = "iss13131-branch-recipient";
const EXTERNAL_EVENT_ID = "iss13131-branch-recipient-event";
const STARTED_AT = "2026-10-26T10:00:00.000Z";
const UPDATED_AT = "2026-10-26T11:00:00.000Z";
const MODEL = "claude-sonnet-4-20250514";
const IMPLEMENTED_ENTRY = "iss13131-entry-implemented";
const IMPLEMENTED_REQUEST_KEY = requestKeyFor(
  claudeTranscriptEntryUuidScheme,
  IMPLEMENTED_ENTRY
);
const EVENT_TOKENS = {
  inputTokens: 10,
  outputTokens: 20,
  cacheReadTokens: 30,
  cacheWriteTokens: 40,
};
const MEASURED_TOKENS = BigInt(
  Object.values(EVENT_TOKENS).reduce((total, tokens) => total + tokens, 0)
);
const EVENT_COST_USD = 0.5;
const tracker = createCommittedTestOrganizationTracker();

type Fixture = {
  organizationId: string;
  branchId: string;
  context: { organizationId: string; userId: string; computeTargetId: string };
};

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13131 allocation projection for a branch-only session",
  () => {
    afterEach(() => tracker.cleanup());

    it("stores the branch as the session's sole recipient, carrying all of its measured usage and cost", async () => {
      const fixture = await seed();

      await agentSessionsService.upsertSessions(
        fixture.context,
        allocationIngestPayload(session())
      );
      const outcome = await runAllocationBackfill({
        maxSessions: 1000,
        organizationIds: [fixture.organizationId],
      });
      // Zero, because the ingest above already enqueued it (ISS-14550) and the
      // walk no longer selects a session that holds a request. The drain below
      // still has it to take, which is what this case is about.
      expect(outcome.organizations[fixture.organizationId]?.enqueued).toBe(0);
      expect(
        await withDb((db) =>
          db.sessionAllocationRecomputeRequest.count({
            where: { organizationId: fixture.organizationId },
          })
        )
      ).toBe(1);
      await drainDueSessionAllocationRecomputes({
        deadline: Number.POSITIVE_INFINITY,
        organizationId: fixture.organizationId,
        perSessionBudgetMs: REFRESH_STALE_ALLOCATIONS_PER_SESSION_BUDGET_MS,
      });

      const stored = await ingestedSession(fixture);
      const shares = await readStoredAllocationShares(stored);
      expect(shares).not.toHaveLength(0);
      expect(new Set(shares.map((share) => share.recipientArtifactId))).toEqual(
        new Set([fixture.branchId])
      );
      expect(sumShareTokens(shares)).toBe(MEASURED_TOKENS);

      const allocation = await readStoredAllocation(stored);
      expect(allocation?.recipientCount).toBe(1);
      expect(allocation?.measuredTokens).toBe(MEASURED_TOKENS);
      expect(allocation?.unattributedTokens).toBe(0n);
      expect(allocation?.allocatedCostMicros).toBe(
        BigInt(EVENT_COST_USD * MICROS_PER_USD)
      );
      expect(sumShareCostMicros(shares)).toBe(allocation?.allocatedCostMicros);
    });

    it("stores nothing during the sync itself (ISS-13517)", async () => {
      const fixture = await seed();

      await agentSessionsService.upsertSessions(
        fixture.context,
        allocationIngestPayload(session())
      );

      const stored = await ingestedSession(fixture);
      expect(await readStoredAllocationShares(stored)).toHaveLength(0);
      expect(await readStoredAllocation(stored)).toBeNull();
    });
  }
);

async function seed(): Promise<Fixture> {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss13131-branch-recipient"
  );
  const [owner, name] = REPOSITORY.split("/");
  const branchId = await withDb(async (db) => {
    await db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${organizationId}`,
          fullName: REPOSITORY,
        }),
        owner,
        name,
        htmlUrl: `https://github.com/${REPOSITORY}`,
      },
      select: { id: true },
    });
    const branch = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: BRANCH,
        status: BranchStatus.Open,
        createdById: user.id,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: branch.id,
        organizationId,
        repositoryFullName: REPOSITORY,
        branchName: BRANCH,
      },
      select: { artifactId: true },
    });
    const issue = await db.artifact.create({
      data: {
        name: "Issue",
        slug: generateSlug(),
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.FEATURE,
        status: DocumentStatus.Draft,
        organizationId,
        createdById: user.id,
        projectId,
      },
      select: { id: true },
    });
    await db.artifactLink.create({
      data: {
        organizationId,
        sourceId: issue.id,
        targetId: branch.id,
        linkType: LinkType.Produces,
      },
      select: { id: true },
    });
    return branch.id;
  });
  return {
    organizationId,
    branchId,
    context: { organizationId, userId: user.id, computeTargetId },
  };
}

function session(): SyncedAgentSession {
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "ISS-13131 branch recipient",
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss13131-branch-recipient",
    startedAt: STARTED_AT,
    updatedAt: UPDATED_AT,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    tokenEvents: [
      {
        externalEventId: EXTERNAL_EVENT_ID,
        model: MODEL,
        ...EVENT_TOKENS,
        estimatedCostUsd: EVENT_COST_USD,
        createdAt: STARTED_AT,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: claudeTranscriptEntryUuidScheme,
          sourceRecordIds: [IMPLEMENTED_ENTRY],
        },
      },
    ],
    artifactRefs: [
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPOSITORY,
        branchName: BRANCH,
        method: GIT_PUSH_METHOD,
        relation: ArtifactRefRelation.Created,
        observedAt: UPDATED_AT,
      },
    ],
    operationEvidence: {
      extractorVersion: OPERATION_EVIDENCE_EXTRACTOR_VERSION,
      digest: "c".repeat(64),
      coverage: {
        harness: "claude",
        evidencePathSupported: true,
        closedloopMcpCalls: 0,
        shellCallsWithOperationIds: 0,
        directApiShellCommands: 0,
        unsupportedToolNames: {},
        claimsDroppedByCap: 0,
      },
      claims: [
        {
          claimKey: `claude:implementation:${BRANCH}`,
          source: OperationClaimSource.ImplementationJoin,
          branch: BRANCH,
          requestKeys: [IMPLEMENTED_REQUEST_KEY],
        },
      ],
    },
  };
}

function sumShareCostMicros(
  shares: readonly {
    provenCostMicros: bigint | null;
    estimatedCostMicros: bigint | null;
  }[]
): bigint {
  return shares.reduce(
    (total, share) =>
      total +
      (share.provenCostMicros ?? 0n) +
      (share.estimatedCostMicros ?? 0n),
    0n
  );
}

async function ingestedSession(
  fixture: Fixture
): Promise<{ organizationId: string; agentSessionId: string }> {
  return {
    organizationId: fixture.organizationId,
    agentSessionId: await ingestedSessionId(
      fixture.organizationId,
      EXTERNAL_SESSION_ID
    ),
  };
}
