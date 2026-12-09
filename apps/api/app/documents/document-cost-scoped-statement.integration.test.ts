import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ATTRIBUTION_CONTRACT_VERSION,
  AttributionRelationshipKind,
} from "@repo/api/src/types/attribution-evidence";
import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostScope } from "@repo/api/src/types/document-costs";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { log } from "@repo/observability/log";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  type SeededIssue,
  seedIssueWithNoWriter,
  seedSameOrganizationCopy,
  seedSessionUsage,
  seedStoredShare,
  seedWritingEvidence,
} from "@/__tests__/support/documents/issue-cost-fixtures.test-db";
import {
  anyTypeScope,
  bothPaths,
  COST_FIXTURE_NOW,
  cards,
  read,
  type Seed,
  seedAllocation,
  seedBranchShare,
  seedDocument,
  seedIssue,
  seedOrganizationIn,
  seedProject,
  seedShare,
} from "@/__tests__/support/documents/scoped-cost-fixtures.test-db";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
} from "@/__tests__/utils/db-helpers";
import {
  MICROS_PER_USD,
  SESSION_ALLOCATION_POLICY_VERSION,
} from "@/app/agent-sessions/service/attribution/session-allocation-inputs";
import { allocateSessionUsage } from "@/app/agent-sessions/service/attribution/session-allocation-service";
import { isAttributionEvidenceEnabledForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { InvalidCostEvidenceReason } from "./document-cost-coverage";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const NOW = COST_FIXTURE_NOW;

const organizations = createCommittedTestOrganizationTracker();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
    true
  );
});

afterAll(async () => {
  await organizations.cleanup();
});

describeIfDb(
  "the aggregating cost statement matches the read it replaces",
  () => {
    it("reads the same cards with the attribution policy flag off as on (ISS-12712 AC-9)", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 3);
      vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
        true
      );
      const on = await read(seed, { types: [DocumentType.Feature] }, {});
      vi.mocked(isAttributionEvidenceEnabledForOrganization).mockResolvedValue(
        false
      );

      const off = await read(seed, { types: [DocumentType.Feature] }, {});

      expect(on.totalEstimatedCost).toBe(3);
      expect(off).toEqual(on);
    });

    it("sums a measured issue's stored window shares", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-09-20", 2);
      await seedShare(seed, issue, "2026-10-01", 3);

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(5);
      expect(aggregate.medianEstimatedCost).toBe(5);
      expect(aggregate.coverage).toEqual({
        documentCount: 1,
        measuredDocumentCount: 1,
        unknownDocumentCount: 0,
      });
    });

    it("medians the measured issues and leaves the unmeasured one out of it", async () => {
      const seed = await seedOrganization();
      const six = await seedIssue(seed);
      const two = await seedIssue(seed);
      const unknown = await seedIssue(seed);
      await seedAllocation(seed.organizationId, six.sessionId);
      await seedAllocation(seed.organizationId, two.sessionId);
      await seedShare(seed, six, "2026-10-01", 6);
      await seedShare(seed, two, "2026-10-01", 2);

      const { aggregate, perDocument } = await bothPaths(seed, [
        six.issueId,
        two.issueId,
        unknown.issueId,
      ]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBeUndefined();
      expect(aggregate.measuredSubsetTotalEstimatedCost).toBe(8);
      expect(aggregate.measuredSubsetMedianEstimatedCost).toBe(4);
      expect(aggregate.coverage).toEqual({
        documentCount: 3,
        measuredDocumentCount: 2,
        unknownDocumentCount: 1,
      });
    });

    it("interpolates the middle two of an even measured population", async () => {
      const seed = await seedOrganization();
      const seeded: SeededIssue[] = [];
      for (const _dollars of [1, 2, 3, 4]) {
        seeded.push(await seedIssue(seed));
      }
      for (const [index, issue] of seeded.entries()) {
        await seedAllocation(seed.organizationId, issue.sessionId);
        await seedShare(seed, issue, "2026-10-01", index + 1);
      }

      const { aggregate, perDocument } = await bothPaths(
        seed,
        seeded.map((issue) => issue.issueId)
      );

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(10);
      expect(aggregate.medianEstimatedCost).toBe(2.5);
    });

    it("leaves an issue with no stored allocation unknown, never zero", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBeUndefined();
      expect(aggregate.measuredSubsetTotalEstimatedCost).toBeUndefined();
      expect(aggregate.coverage?.unknownDocumentCount).toBe(1);
    });

    it("reads a proven-token share with no proven cost as unknown", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", null);

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBeUndefined();
    });

    it("reads an estimated-token share with no estimated cost as unknown", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await withDb((db) =>
        db.agentSessionAllocationShare.create({
          data: {
            organizationId: seed.organizationId,
            sessionArtifactId: issue.sessionId,
            recipientArtifactId: issue.issueId,
            bucketStart: new Date("2026-10-01T00:00:00.000Z"),
            estimatedTokens: 100n,
            asOf: NOW,
          },
          select: { id: true },
        })
      );

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBeUndefined();
    });

    it("gives an issue its writer allocated nothing a measured zero", async () => {
      const seed = await seedOrganization();
      const paid = await seedIssue(seed);
      const nothing = await seedIssue(seed, paid.sessionId);
      await seedAllocation(seed.organizationId, paid.sessionId);
      await seedShare(seed, paid, "2026-10-01", 4);

      const { aggregate, perDocument } = await bothPaths(seed, [
        paid.issueId,
        nothing.issueId,
      ]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(4);
      expect(aggregate.medianEstimatedCost).toBe(2);
      expect(aggregate.coverage?.measuredDocumentCount).toBe(2);
    });

    it.each([
      [
        "contract",
        { contractVersion: ATTRIBUTION_CONTRACT_VERSION + 1 },
        { cost: 4, unknown: 0 },
      ],
      [
        "policy",
        { policyVersion: SESSION_ALLOCATION_POLICY_VERSION - 1 },
        { cost: 4, unknown: 0 },
      ],
    ])(
      "reads an allocation written under another %s version",
      async (_name, versions, expected) => {
        const seed = await seedOrganization();
        const issue = await seedIssue(seed);
        await seedAllocation(seed.organizationId, issue.sessionId, versions);
        await seedShare(seed, issue, "2026-10-01", 4);

        const { aggregate, perDocument } = await bothPaths(seed, [
          issue.issueId,
        ]);

        expect(cards(aggregate)).toEqual(cards(perDocument));
        expect(aggregate.totalEstimatedCost).toBe(expected.cost);
        expect(aggregate.coverage?.unknownDocumentCount).toBe(expected.unknown);
      }
    );

    it("selects stored buckets in [startDate, endDate) without reweighting", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-09-30", 2);
      await seedShare(seed, issue, "2026-10-01", 3);
      await seedShare(seed, issue, "2026-10-02", 11);

      const { aggregate, perDocument } = await bothPaths(
        seed,
        [issue.issueId],
        {
          startDate: "2026-10-01T00:00:00.000Z",
          endDate: "2026-10-02T00:00:00.000Z",
        }
      );

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(3);
    });

    it("keeps the bucket of a mid-day startDate's own UTC day", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-09-30", 2);
      await seedShare(seed, issue, "2026-10-01", 3);

      const { aggregate, perDocument } = await bothPaths(
        seed,
        [issue.issueId],
        { startDate: "2026-10-01T15:00:00.000Z" }
      );

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(3);
    });

    it("bins each stored bucket on its own sparkline day", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-09-20", 2);
      await seedShare(seed, issue, "2026-10-01", 3);

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      const total = aggregate.trendlines?.totalEstimatedCost ?? [];
      expect(total).toHaveLength(14);
      expect(total[0]).toBe(0);
      expect(total[12]).toBe(3);
      expect(total[13]).toBe(0);
    });

    it("leaves an issue no session wrote unknown, never a measured zero", async () => {
      const seed = await seedOrganization();
      const measured = await seedIssue(seed);
      await seedAllocation(seed.organizationId, measured.sessionId);
      await seedShare(seed, measured, "2026-10-01", 4);
      const unwritten = await seedIssueWithNoWriter(seed.organizationId);

      const { aggregate, perDocument } = await bothPaths(seed, [
        measured.issueId,
        unwritten,
      ]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBeUndefined();
      expect(aggregate.measuredSubsetTotalEstimatedCost).toBe(4);
      expect(aggregate.coverage).toEqual({
        documentCount: 2,
        measuredDocumentCount: 1,
        unknownDocumentCount: 1,
      });
    });

    it("leaves an issue whose only writing evidence has no receipt unknown (ISS-13966)", async () => {
      const seed = await seedOrganization();
      const measured = await seedIssue(seed);
      await seedAllocation(seed.organizationId, measured.sessionId);
      await seedShare(seed, measured, "2026-10-01", 4);
      const backfilled: SeededIssue = {
        issueId: await seedIssueWithNoWriter(seed.organizationId),
        sessionId: await createTestSessionDetail({
          organizationId: seed.organizationId,
          userId: seed.userId,
          label: "iss13966-receiptless-writer",
        }),
      };
      await seedWritingEvidence(
        seed.organizationId,
        backfilled.sessionId,
        backfilled.issueId,
        AttributionRelationshipKind.Creation,
        null
      );
      await seedAllocation(seed.organizationId, backfilled.sessionId);
      await seedShare(seed, backfilled, "2026-10-01", 3);

      const { aggregate, perDocument } = await bothPaths(seed, [
        measured.issueId,
        backfilled.issueId,
      ]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.measuredSubsetTotalEstimatedCost).toBe(4);
      expect(aggregate.coverage).toEqual({
        documentCount: 2,
        measuredDocumentCount: 1,
        unknownDocumentCount: 1,
      });
    });

    it("prices a writer whose usage lives on a sibling copy of its session", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      const { copyId } = await seedSameOrganizationCopy(
        seed.organizationId,
        seed.userId,
        issue.sessionId
      );
      await seedSessionUsage(copyId, NOW);
      await seedAllocation(seed.organizationId, copyId);
      await seedStoredShare(
        seed.organizationId,
        { sessionId: copyId, issueId: issue.issueId },
        "2026-10-01",
        6,
        NOW
      );

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(6);
    });

    it("counts an estimated-cost share the same as a proven one", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await withDb((db) =>
        db.agentSessionAllocationShare.create({
          data: {
            organizationId: seed.organizationId,
            sessionArtifactId: issue.sessionId,
            recipientArtifactId: issue.issueId,
            bucketStart: new Date("2026-10-01T00:00:00.000Z"),
            estimatedTokens: 100n,
            estimatedCostMicros: BigInt(3 * MICROS_PER_USD),
            asOf: NOW,
          },
          select: { id: true },
        })
      );

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(3);
    });

    it("prices only the scope's subtype, leaving a sibling document out", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      await seedIssueWithNoWriter(seed.organizationId, DocumentType.Prd);

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.coverage?.documentCount).toBe(1);
      expect(aggregate.totalEstimatedCost).toBe(4);
    });

    it("prices a Documents listing from the predicate, as an Issues one", async () => {
      const seed = await seedOrganization();
      const plan = await seedDocument(seed, DocumentType.ImplementationPlan);
      const prd = await seedDocument(seed, DocumentType.Prd);
      await seedAllocation(seed.organizationId, plan.sessionId);
      await seedAllocation(seed.organizationId, prd.sessionId);
      await seedShare(seed, plan, "2026-09-20", 2);
      await seedShare(seed, plan, "2026-10-01", 4);
      await seedShare(seed, prd, "2026-10-01", 8);
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 99);

      const documents: DocumentCostScope = {
        types: [DocumentType.Prd, DocumentType.ImplementationPlan],
      };
      const aggregate = await read(seed, documents, {});
      const perDocument = await read(
        seed,
        { ...documents, artifactIds: [plan.issueId, prd.issueId] },
        {}
      );

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(14);
      expect(aggregate.medianEstimatedCost).toBe(7);
      expect(aggregate.coverage).toEqual({
        documentCount: 2,
        measuredDocumentCount: 2,
        unknownDocumentCount: 0,
      });
      expect(aggregate.trendlines?.totalEstimatedCost[12]).toBe(12);
    });

    it("prices a project's documents from a project predicate", async () => {
      const seed = await seedOrganization();
      const projectId = await seedProject(seed);
      const inProject = await seedDocument(seed, DocumentType.Prd, projectId);
      await seedAllocation(seed.organizationId, inProject.sessionId);
      await seedShare(seed, inProject, "2026-10-01", 5);
      const elsewhere = await seedDocument(
        seed,
        DocumentType.Prd,
        await seedProject(seed)
      );
      await seedAllocation(seed.organizationId, elsewhere.sessionId);
      await seedShare(seed, elsewhere, "2026-10-01", 77);

      const result = await read(
        seed,
        { projectId, types: [DocumentType.Prd] },
        {}
      );

      expect(result.totalEstimatedCost).toBe(5);
      expect(result.coverage).toEqual({
        documentCount: 1,
        measuredDocumentCount: 1,
        unknownDocumentCount: 0,
      });
    });

    it("prices a project's branch share beside its document share", async () => {
      const seed = await seedOrganization();
      const projectId = await seedProject(seed);
      const plan = await seedDocument(
        seed,
        DocumentType.ImplementationPlan,
        projectId
      );
      await seedAllocation(seed.organizationId, plan.sessionId);
      await seedShare(seed, plan, "2026-10-01", 5);
      const branch = await seedBranchShare(seed, projectId, "2026-10-01", 7);

      const anyType = await read(seed, anyTypeScope(projectId), {});
      const documentsOnly = await read(
        seed,
        { projectId, types: [DocumentType.ImplementationPlan] },
        {}
      );

      expect(anyType.totalEstimatedCost).toBe(12);
      expect(anyType.coverage).toEqual({
        documentCount: 2,
        measuredDocumentCount: 2,
        unknownDocumentCount: 0,
      });
      expect(anyType.trendlines?.totalEstimatedCost[12]).toBe(12);
      expect(documentsOnly.totalEstimatedCost).toBe(5);
      expect(documentsOnly.coverage?.documentCount).toBe(1);
      expect(branch.branchId).not.toBe(plan.issueId);
    });

    it("reads a branch unknown while one of its implementing sessions holds no allocation", async () => {
      const seed = await seedOrganization();
      const projectId = await seedProject(seed);
      const stored = await seedBranchShare(seed, projectId, "2026-10-01", 7);
      const unallocated = await createTestSessionDetail({
        organizationId: seed.organizationId,
        userId: seed.userId,
        label: "iss13833-branch-unallocated",
      });
      await seedWritingEvidence(
        seed.organizationId,
        unallocated,
        stored.branchId,
        AttributionRelationshipKind.Implementation
      );

      const result = await read(seed, anyTypeScope(projectId), {});

      expect(result.totalEstimatedCost).toBeUndefined();
      expect(result.measuredSubsetTotalEstimatedCost).toBeUndefined();
      expect(result.coverage).toEqual({
        documentCount: 1,
        measuredDocumentCount: 0,
        unknownDocumentCount: 1,
      });
    });

    it.each([
      [
        "contract",
        { contractVersion: ATTRIBUTION_CONTRACT_VERSION + 1 },
        { cost: 7, measured: 1, unknown: 0 },
      ],
      [
        "policy",
        { policyVersion: SESSION_ALLOCATION_POLICY_VERSION - 1 },
        { cost: 7, measured: 1, unknown: 0 },
      ],
    ])(
      "reads a branch share whose allocation is at another %s version",
      async (_name, versions, expected) => {
        const seed = await seedOrganization();
        const projectId = await seedProject(seed);
        await seedBranchShare(seed, projectId, "2026-10-01", 7, versions);

        const result = await read(seed, anyTypeScope(projectId), {});

        expect(result.totalEstimatedCost).toBe(expected.cost);
        expect(result.measuredSubsetTotalEstimatedCost).toBeUndefined();
        expect(result.coverage).toEqual({
          documentCount: 1,
          measuredDocumentCount: expected.measured,
          unknownDocumentCount: expected.unknown,
        });
      }
    );

    it("reads a branch share carrying tokens no price covers as unknown", async () => {
      const seed = await seedOrganization();
      const projectId = await seedProject(seed);
      const priced = await seedDocument(
        seed,
        DocumentType.ImplementationPlan,
        projectId
      );
      await seedAllocation(seed.organizationId, priced.sessionId);
      await seedShare(seed, priced, "2026-10-01", 5);
      await seedBranchShare(seed, projectId, "2026-10-01", null);

      const result = await read(seed, anyTypeScope(projectId), {});

      expect(result.totalEstimatedCost).toBeUndefined();
      expect(result.measuredSubsetTotalEstimatedCost).toBe(5);
      expect(result.coverage).toEqual({
        documentCount: 2,
        measuredDocumentCount: 1,
        unknownDocumentCount: 1,
      });
    });

    it.each([
      ["reference", AttributionRelationshipKind.Reference],
      ["usage", AttributionRelationshipKind.Usage],
    ])(
      "leaves an issue whose only evidence is %s unknown, never a measured zero",
      async (_name, relationshipKind) => {
        const seed = await seedOrganization();
        const read_ = await seedIssueWithNoWriter(seed.organizationId);
        const session = await createTestSessionDetail({
          organizationId: seed.organizationId,
          userId: seed.userId,
          label: "iss13833-non-writing",
        });
        await seedWritingEvidence(
          seed.organizationId,
          session,
          read_,
          relationshipKind
        );
        await seedAllocation(seed.organizationId, session);

        const result = await read(seed, { types: [DocumentType.Feature] }, {});

        expect(result.totalEstimatedCost).toBeUndefined();
        expect(result.measuredSubsetTotalEstimatedCost).toBeUndefined();
        expect(result.coverage).toEqual({
          documentCount: 1,
          measuredDocumentCount: 0,
          unknownDocumentCount: 1,
        });
      }
    );

    it("keeps a project's session artifacts out of the cost denominator", async () => {
      const seed = await seedOrganization();
      const projectId = await seedProject(seed);
      const plan = await seedDocument(
        seed,
        DocumentType.ImplementationPlan,
        projectId
      );
      await seedAllocation(seed.organizationId, plan.sessionId);
      await seedShare(seed, plan, "2026-10-01", 5);
      await seedBranchShare(seed, projectId, "2026-10-01", 7);
      await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId: seed.organizationId,
            projectId,
            type: ArtifactType.Session,
            name: "iss13833-project-session",
            status: SESSION_STATUS.ACTIVE,
          },
          select: { id: true },
        })
      );

      const result = await read(seed, anyTypeScope(projectId), {});

      expect(result.coverage).toEqual({
        documentCount: 2,
        measuredDocumentCount: 2,
        unknownDocumentCount: 0,
      });
      expect(result.totalEstimatedCost).toBe(12);
    });

    it("emits no per-document rows on the aggregate path", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);

      const { aggregate } = await bothPaths(seed, [issue.issueId]);

      expect(aggregate.artifacts).toEqual([]);
      expect("sessionCosts" in aggregate).toBe(false);
    });

    it("ignores an evidence row in another organization that targets this one's issue", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      const foreign = await seedOrganization();
      const foreignSession = await createTestSessionDetail({
        organizationId: foreign.organizationId,
        userId: foreign.userId,
        label: "iss13711-foreign-writer",
      });
      await seedWritingEvidence(
        foreign.organizationId,
        foreignSession,
        issue.issueId
      );

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(4);
      expect(aggregate.coverage?.measuredDocumentCount).toBe(1);
    });

    it("fails the read when a writer's session record is in another organization", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      const foreign = await seedOrganization();
      const foreignSession = await createTestSessionDetail({
        organizationId: foreign.organizationId,
        userId: foreign.userId,
        label: "iss13711-foreign-writer-record",
      });
      await seedWritingEvidence(
        seed.organizationId,
        foreignSession,
        issue.issueId
      );
      await seedAllocation(seed.organizationId, foreignSession);
      await seedStoredShare(
        seed.organizationId,
        { sessionId: foreignSession, issueId: issue.issueId },
        "2026-10-01",
        9,
        NOW
      );
      const errorLog = vi
        .spyOn(log, "error")
        .mockImplementation(() => undefined);

      expect(await failureMessages(seed, issue)).toEqual([
        expect.stringContaining("another organization"),
        expect.stringContaining("another organization"),
      ]);
      expect(errorLog).toHaveBeenCalledWith(
        "[document-cost] Invalid token-event cost",
        expect.objectContaining({
          organizationId: seed.organizationId,
          reason: InvalidCostEvidenceReason.ForeignOrganizationWriter,
        })
      );
    });

    it("reads a same-organization writer while another organization holds sessions", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      const foreign = await seedOrganization();
      await createTestSessionDetail({
        organizationId: foreign.organizationId,
        userId: foreign.userId,
        label: "iss13711-foreign-bystander",
      });
      const sameOrganizationSession = await createTestSessionDetail({
        organizationId: seed.organizationId,
        userId: seed.userId,
        label: "iss13711-same-org-writer-record",
      });
      await seedWritingEvidence(
        seed.organizationId,
        sameOrganizationSession,
        issue.issueId
      );
      await seedAllocation(seed.organizationId, sameOrganizationSession);

      const aggregate = await read(seed, { types: [DocumentType.Feature] }, {});

      expect(aggregate.totalEstimatedCost).toBe(4);
    });

    it("fails the read when a foreign copy names this organization's writer", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      const foreign = await seedOrganization();
      const foreignSession = await createTestSessionDetail({
        organizationId: foreign.organizationId,
        userId: foreign.userId,
        label: "iss13711-foreign-copy",
      });
      await seedSessionUsage(foreignSession, NOW);
      await pointCopyAt(foreignSession, issue.sessionId);

      expect(await failureMessages(seed, issue)).toEqual([
        expect.stringContaining("another organization"),
        expect.stringContaining("another organization"),
      ]);
    });

    it("fails a session allocation whose copy group crosses organizations", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      const foreign = await seedOrganization();
      const foreignSession = await createTestSessionDetail({
        organizationId: foreign.organizationId,
        userId: foreign.userId,
        label: "iss13711-foreign-allocation-copy",
      });
      await pointCopyAt(foreignSession, issue.sessionId);

      await expect(
        allocateSessionUsage({
          organizationId: seed.organizationId,
          agentSessionId: issue.sessionId,
        })
      ).rejects.toThrow("another organization");
    });

    it("fails the read when this organization's writer names a foreign copy", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      const foreign = await seedOrganization();
      const foreignSession = await createTestSessionDetail({
        organizationId: foreign.organizationId,
        userId: foreign.userId,
        label: "iss13711-foreign-canonical",
      });
      await pointCopyAt(issue.sessionId, foreignSession);

      expect(await failureMessages(seed, issue)).toEqual([
        expect.stringContaining("another organization"),
        expect.stringContaining("another organization"),
      ]);
    });

    it("never counts another organization's issues, allocations or shares", async () => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      await seedAllocation(seed.organizationId, issue.sessionId);
      await seedShare(seed, issue, "2026-10-01", 4);
      const foreign = await seedOrganization();
      const foreignIssue = await seedIssue(foreign);
      await seedAllocation(foreign.organizationId, foreignIssue.sessionId);
      await seedShare(foreign, foreignIssue, "2026-10-01", 99);

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(4);
      expect(aggregate.coverage?.documentCount).toBe(1);
    });
  }
);

async function failureMessages(
  seed: Seed,
  issue: SeededIssue
): Promise<string[]> {
  const scopes: DocumentCostScope[] = [
    { types: [DocumentType.Feature] },
    { types: [DocumentType.Feature], artifactIds: [issue.issueId] },
  ];
  return await Promise.all(
    scopes.map((scope) =>
      read(seed, scope, {}).then(
        () => "read succeeded",
        (error: Error) => error.message
      )
    )
  );
}

function pointCopyAt(sessionId: string, canonicalCopyId: string) {
  return withDb(
    (db) =>
      db.$executeRaw`
        UPDATE "session_detail"
           SET "canonical_copy_id" = ${canonicalCopyId}::uuid
         WHERE "artifact_id" = ${sessionId}::uuid`
  );
}

function seedOrganization(): Promise<Seed> {
  return seedOrganizationIn(organizations);
}
