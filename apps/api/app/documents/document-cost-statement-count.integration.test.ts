import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DOCUMENT_COST_BATCH_SIZE } from "@repo/api/src/types/document-costs";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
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
  seedIssueWrittenBySession,
  seedStoredAllocation,
  seedStoredShare,
} from "@/__tests__/support/documents/issue-cost-fixtures.test-db";
import {
  countPrismaStatements,
  type StatementCounter,
} from "@/__tests__/support/documents/prisma-statement-counter.test-db";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { documentCostScopeService } from "./document-cost-scope-service";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const NOW = new Date("2026-10-02T12:00:00.000Z");
const MEASURED_DAY = "2026-10-01";
const SCOPE_TYPES = [DocumentType.Prd, DocumentType.ImplementationPlan];
const PLAN_DOLLARS = 4;
const PRD_DOLLARS = 8;

const EXTRA_DOCUMENTS = DOCUMENT_COST_BATCH_SIZE + 100;

const AGGREGATE_STATEMENTS = 2;

const organizations = createCommittedTestOrganizationTracker();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(async () => {
  await organizations.cleanup();
});

describeIfDb("the aggregating cost read's statements per population", () => {
  it("answers a Documents predicate in the aggregate's two statements, at both population sizes", async () => {
    const seed = await seedOrganization();
    const plan = await seedDocument(seed, DocumentType.ImplementationPlan);
    const prd = await seedDocument(seed, DocumentType.Prd);
    await seedStoredAllocation(seed.organizationId, plan.sessionId, NOW);
    await seedStoredAllocation(seed.organizationId, prd.sessionId, NOW);
    await seedStoredShare(
      seed.organizationId,
      plan,
      MEASURED_DAY,
      PLAN_DOLLARS,
      NOW
    );
    await seedStoredShare(
      seed.organizationId,
      prd,
      MEASURED_DAY,
      PRD_DOLLARS,
      NOW
    );
    await withDb((db) => db.$queryRaw`SELECT 1`);
    const { counter, restore } = countPrismaStatements();

    try {
      const small = await measure(seed, counter);
      await seedBareDocuments(seed, EXTRA_DOCUMENTS);
      const large = await measure(seed, counter);

      expect(small.response.coverage?.documentCount).toBe(2);
      expect(large.response.coverage?.documentCount).toBe(2 + EXTRA_DOCUMENTS);
      expect(large.response.coverage?.unknownDocumentCount).toBe(
        EXTRA_DOCUMENTS
      );
      expect(small.response.totalEstimatedCost).toBe(
        PLAN_DOLLARS + PRD_DOLLARS
      );
      expect(large.response.measuredSubsetTotalEstimatedCost).toBe(
        PLAN_DOLLARS + PRD_DOLLARS
      );

      expect(large.statements).toBe(small.statements);
      expect(small.statements).toBe(AGGREGATE_STATEMENTS);
    } finally {
      restore();
    }
  });
});

type Seed = { organizationId: string; userId: string };

async function seedOrganization(): Promise<Seed> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  return { organizationId, userId: user.id };
}

function seedDocument(seed: Seed, subtype: DocumentType) {
  return seedIssueWrittenBySession(
    seed.organizationId,
    seed.userId,
    undefined,
    { subtype }
  );
}

async function seedBareDocuments(seed: Seed, count: number): Promise<void> {
  await withDb((db) =>
    db.artifact.createMany({
      data: Array.from({ length: count }, (_unused, index) => ({
        organizationId: seed.organizationId,
        type: ArtifactType.Document,
        subtype: DocumentType.Prd,
        name: `cost-statement-count-${index}`,
        status: DocumentStatus.Draft,
      })),
    })
  );
}

async function measure(seed: Seed, counter: StatementCounter) {
  counter.count = 0;
  counter.enabled = true;
  const result = await documentCostScopeService.read(
    seed.organizationId,
    seed.userId,
    { artifactIds: [], scope: { types: SCOPE_TYPES } }
  );
  counter.enabled = false;
  if (!result.ok) {
    throw new Error(
      `scoped cost read refused: ${JSON.stringify(result.error)}`
    );
  }
  return { response: result.value, statements: counter.count };
}
