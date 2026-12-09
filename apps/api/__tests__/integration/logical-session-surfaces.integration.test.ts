import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  seedBranchWrittenBy,
  seedComputeTargetPair,
  seedSessionCopy,
} from "@/__tests__/support/agent-sessions/logical-session-copies.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { foldToCanonicalSessionIds } from "@/app/agent-sessions/service/logical-session-fold";
import type {
  SessionListInput,
  SessionUsageInput,
} from "@/app/agent-sessions/service/records";
import {
  listRelatedSessions,
  listRelatedSessionsForArtifacts,
} from "@/app/agent-sessions/service/related-sessions";
import { readSessionListKeyset } from "@/app/agent-sessions/service/session-list-compiled-read";
import { buildAgentSessionStatusCounts } from "@/app/agent-sessions/service/status-counts";
import { readPriorUsageFigures } from "@/app/agent-sessions/service/usage-comparison";
import { branchLinkedSessionCountSql } from "@/app/branches/branch-contribution-sql";
import { branchTraceService } from "@/app/branches/branch-trace-service";

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => false),
}));

const organizations = createCommittedTestOrganizationTracker();
const STARTED_AT = new Date("2026-11-01T09:00:00.000Z");

const LOGICAL_SESSION_COUNT = 2;
const MERGED_ROW_COST = 1.25;
const MERGED_ROW_INPUT_TOKENS = 125;
const FORK_COST = 1.1;
const FORK_INPUT_TOKENS = 110;
const SUMMARY_COST = 2.35;
const SUMMARY_INPUT_TOKENS = 235;

type World = {
  organizationId: string;
  ownerId: string;
  canonical: string;
  copy: string;
  fork: string;
  branchId: string;
  copyOnlyDocumentId: string;
  bothCopiesDocumentId: string;
};

let world: World;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12817 one row per logical session",
  () => {
    beforeAll(async () => {
      world = await seedWorld();
    });

    afterAll(() => organizations.cleanup());

    it("lists the canonical copy and the fork, with the copy's own event added to the merged row", async () => {
      const list = await agentSessionsService.findSessions(
        listInput(world.organizationId)
      );

      expect(list.total).toBe(LOGICAL_SESSION_COUNT);
      expect(
        list.items
          .map((item) => ({
            id: item.id,
            cost: item.estimatedCost,
            input: item.inputTokens,
          }))
          .sort((a, b) => a.id.localeCompare(b.id))
      ).toEqual(
        [
          {
            id: world.canonical,
            cost: MERGED_ROW_COST,
            input: MERGED_ROW_INPUT_TOKENS,
          },
          { id: world.fork, cost: FORK_COST, input: FORK_INPUT_TOKENS },
        ].sort((a, b) => a.id.localeCompare(b.id))
      );
    });

    it("serves each logical session once across keyset pages whose sort keys tie", async () => {
      const seen: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await readSessionListKeyset(
          {
            pageMode: ListPageMode.Keyset,
            limit: 1,
            ...(cursor ? { cursor } : {}),
          },
          { organizationId: world.organizationId }
        );
        if (!page.ok) {
          throw new Error(`keyset read refused: ${page.refused.code}`);
        }
        seen.push(...page.body.items.map((item) => item.id));
        cursor = page.body.hasMore ? page.body.nextCursor : undefined;
      } while (cursor);

      expect([...seen].sort()).toEqual([world.canonical, world.fork].sort());
    });

    it("orders the Cost sort by the merged row's cost, not its stored cost", async () => {
      const list = await agentSessionsService.findSessions(
        listInput(world.organizationId, { sortBy: "cost", sortDir: "asc" })
      );

      expect(list.items.map((item) => item.id)).toEqual([
        world.fork,
        world.canonical,
      ]);
    });

    it("counts and totals the same population in the summary, its facets and the status counts", async () => {
      const usage = usageInput(world.organizationId);
      const summary = await agentSessionsService.getUsageSummary(usage);
      const statusCounts = await buildAgentSessionStatusCounts(usage);

      expect(summary.totalSessions).toBe(LOGICAL_SESSION_COUNT);
      expect(statusCounts.total).toBe(LOGICAL_SESSION_COUNT);
      expect(
        summary.byHarness.reduce((sum, row) => sum + row.sessionCount, 0)
      ).toBe(LOGICAL_SESSION_COUNT);
      expect(summary.totalInputTokens).toBe(SUMMARY_INPUT_TOKENS);
      expect(summary.totalEstimatedCost).toBeCloseTo(SUMMARY_COST, 6);
      expect(
        summary.byHarness.reduce((sum, row) => sum + row.inputTokens, 0)
      ).toBe(SUMMARY_INPUT_TOKENS);
      expect(
        summary.byHarness.reduce((sum, row) => sum + row.estimatedCost, 0)
      ).toBeCloseTo(SUMMARY_COST, 6);
      expect(
        summary.byUser.reduce((sum, row) => sum + row.sessionCount, 0)
      ).toBe(LOGICAL_SESSION_COUNT);
      expect(
        summary.byUser.reduce((sum, row) => sum + row.inputTokens, 0)
      ).toBe(SUMMARY_INPUT_TOKENS);
      expect(
        summary.byUser.reduce((sum, row) => sum + row.estimatedCost, 0)
      ).toBeCloseTo(SUMMARY_COST, 6);
    });

    it("counts one record per logical session under a scoped owner, as the list does", async () => {
      const filters = {
        quality: "all" as const,
        userId: world.ownerId,
        userIds: [world.ownerId],
      };
      const list = await agentSessionsService.findSessions({
        organizationId: world.organizationId,
        filters,
      });
      const summary = await agentSessionsService.getUsageSummary({
        organizationId: world.organizationId,
        filters,
      });

      expect(list.total).toBe(LOGICAL_SESSION_COUNT);
      expect(summary.totalSessions).toBe(LOGICAL_SESSION_COUNT);
      expect(summary.totalInputTokens).toBe(SUMMARY_INPUT_TOKENS);
    });

    it("exports one session per logical session, as the list counts", async () => {
      const { rows } = await agentSessionsService.findExportRows(
        usageInput(world.organizationId)
      );

      expect(rows.reduce((sum, row) => sum + row.sessionCount, 0)).toBe(
        LOGICAL_SESSION_COUNT
      );
    });

    it("reads the prior period over the same logical sessions as the current one", async () => {
      const prior = await readPriorUsageFigures({
        input: usageInput(world.organizationId),
        priorWindow: {
          startDate: "2026-11-01T00:00:00.000Z",
          endDate: "2026-11-01T23:59:59.999Z",
        },
      });

      expect(prior.totalSessions).toBe(LOGICAL_SESSION_COUNT);
      expect(prior.totalTokens).toBe(SUMMARY_INPUT_TOKENS);
      expect(prior.totalEstimatedCost).toBeCloseTo(SUMMARY_COST, 6);
    });

    it("opens the merged row's detail with the cost and tokens the list row shows", async () => {
      const detail = await agentSessionsService.findSessionDetail({
        organizationId: world.organizationId,
        id: world.canonical,
      });

      expect(detail?.estimatedCost).toBeCloseTo(MERGED_ROW_COST, 6);
      expect(detail?.inputTokens).toBe(MERGED_ROW_INPUT_TOKENS);
    });

    it("names the copy by its canonical copy wherever ids are folded", async () => {
      expect(
        await foldToCanonicalSessionIds(world.organizationId, [
          world.copy,
          world.canonical,
          world.fork,
        ])
      ).toEqual([world.canonical, world.fork]);
    });

    it("names a document's Related Sessions row by the canonical copy when only the other copy wrote it", async () => {
      const related = await listRelatedSessions(
        world.organizationId,
        world.copyOnlyDocumentId,
        25
      );

      expect(related.total).toBe(LOGICAL_SESSION_COUNT);
      expect(
        related.items.map((item) => item.sessionArtifactId).sort()
      ).toEqual([world.canonical, world.fork].sort());
    });

    it("shows a document both copies wrote as one Related Sessions row, single and batched", async () => {
      const single = await listRelatedSessions(
        world.organizationId,
        world.bothCopiesDocumentId,
        25
      );
      const batch = await listRelatedSessionsForArtifacts(
        world.organizationId,
        [world.bothCopiesDocumentId, world.copyOnlyDocumentId],
        25,
        undefined
      );

      expect(single.items.map((item) => item.sessionArtifactId)).toEqual([
        world.canonical,
      ]);
      expect(single.total).toBe(1);
      expect(
        (batch[world.bothCopiesDocumentId]?.items ?? []).map(
          (item) => item.sessionArtifactId
        )
      ).toEqual([world.canonical]);
      expect(
        (batch[world.copyOnlyDocumentId]?.items ?? [])
          .map((item) => item.sessionArtifactId)
          .sort()
      ).toEqual([world.canonical, world.fork].sort());
    });

    it("counts a branch's two-machine session once", async () => {
      const [row] = await withDb(
        (db) => db.$queryRaw<{ count: number }[]>`
          SELECT ${branchLinkedSessionCountSql()} AS count
          FROM artifacts a
          WHERE a.id = ${world.branchId}::uuid
        `
      );

      expect(row?.count).toBe(LOGICAL_SESSION_COUNT);
    });

    it("traces the branch's two-machine session once, as its canonical copy", async () => {
      const sessions = await withDb((db) =>
        branchTraceService.findQualifyingBranchTraceSessions(
          db,
          world.organizationId,
          world.branchId
        )
      );

      expect(
        sessions.map((session) => session.identity.artifactId).sort()
      ).toEqual([world.canonical, world.fork].sort());
    });
  }
);

function listInput(
  organizationId: string,
  sort: Pick<SessionListInput["filters"], "sortBy" | "sortDir"> = {}
): SessionListInput {
  return { organizationId, filters: { quality: "all", ...sort } };
}

function usageInput(organizationId: string): SessionUsageInput {
  return { organizationId, filters: { quality: "all" } };
}

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const { lower, higher } = await seedComputeTargetPair(
    organizationId,
    owner.id
  );
  const externalId = `iss12817-two-machine-${v7()}`;
  const shared = [
    { id: "e1", cost: 0.4, input: 40 },
    { id: "e2", cost: 0.6, input: 60 },
  ];
  const canonical = await seedSessionCopy(organizationId, owner.id, {
    startedAt: STARTED_AT,
    computeTargetId: lower,
    externalSessionId: externalId,
    cost: 1,
    input: 100,
    events: shared,
  });
  const copy = await seedSessionCopy(organizationId, owner.id, {
    startedAt: STARTED_AT,
    computeTargetId: higher,
    externalSessionId: externalId,
    cost: 1.25,
    input: 125,
    events: [...shared, { id: "e3", cost: 0.25, input: 25 }],
  });
  const fork = await seedSessionCopy(organizationId, owner.id, {
    startedAt: STARTED_AT,
    computeTargetId: lower,
    externalSessionId: `${externalId}-fork`,
    cost: FORK_COST,
    input: FORK_INPUT_TOKENS,
    events: [{ id: "f1", cost: FORK_COST, input: FORK_INPUT_TOKENS }],
  });
  const branchId = await seedBranchWrittenBy(organizationId, owner.id, [
    canonical,
    copy,
    fork,
  ]);
  const copyOnlyDocumentId = await seedWrittenDocument(
    organizationId,
    owner.id,
    [copy, fork]
  );
  const bothCopiesDocumentId = await seedWrittenDocument(
    organizationId,
    owner.id,
    [canonical, copy]
  );
  return {
    organizationId,
    ownerId: owner.id,
    canonical,
    copy,
    fork,
    branchId,
    copyOnlyDocumentId,
    bothCopiesDocumentId,
  };
}

async function seedWrittenDocument(
  organizationId: string,
  createdById: string,
  sessionIds: readonly string[]
): Promise<string> {
  return await withDb(async (db) => {
    const document = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Document,
        name: `iss12817-document-${v7()}`,
        status: DocumentStatus.Draft,
        createdById,
      },
      select: { id: true },
    });
    await db.artifactLink.createMany({
      data: sessionIds.map((sourceId) => ({
        organizationId,
        sourceId,
        targetId: document.id,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
      })),
    });
    return document.id;
  });
}
