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
  seedSameOrganizationCopy,
  seedSessionUsage,
  seedStoredShare,
} from "@/__tests__/support/documents/issue-cost-fixtures.test-db";
import {
  bothPaths,
  COST_FIXTURE_NOW,
  cards,
  type Seed,
  seedAllocation,
  seedIssue,
  seedOrganizationIn,
} from "@/__tests__/support/documents/scoped-cost-fixtures.test-db";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importActual) => ({
  ...(await importActual<
    typeof import("@/lib/attribution-evidence-policy-feature")
  >()),
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => true),
}));

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = COST_FIXTURE_NOW;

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

describeIfDb("cost cards over a session's copies (ISS-14367)", () => {
  it.each([
    ["the writer's record", "writer"],
    ["its sibling copy", "copy"],
  ] as const)(
    "prices a recipient when only %s of its usage-bearing copies holds an allocation",
    async (_name, allocated) => {
      const seed = await seedOrganization();
      const issue = await seedIssue(seed);
      const { copyId } = await seedSameOrganizationCopy(
        seed.organizationId,
        seed.userId,
        issue.sessionId
      );
      await seedSessionUsage(issue.sessionId, NOW);
      await seedSessionUsage(copyId, NOW);
      const allocatedId = allocated === "writer" ? issue.sessionId : copyId;
      await seedAllocation(seed.organizationId, allocatedId);
      await seedStoredShare(
        seed.organizationId,
        { sessionId: allocatedId, issueId: issue.issueId },
        "2026-10-01",
        5,
        NOW
      );

      const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

      expect(cards(aggregate)).toEqual(cards(perDocument));
      expect(aggregate.totalEstimatedCost).toBe(5);
      expect(aggregate.coverage).toEqual({
        documentCount: 1,
        measuredDocumentCount: 1,
        unknownDocumentCount: 0,
      });
    }
  );

  it("leaves a recipient unknown when no usage-bearing copy of its session holds an allocation", async () => {
    const seed = await seedOrganization();
    const issue = await seedIssue(seed);
    const { copyId } = await seedSameOrganizationCopy(
      seed.organizationId,
      seed.userId,
      issue.sessionId
    );
    await seedSessionUsage(issue.sessionId, NOW);
    await seedSessionUsage(copyId, NOW);

    const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

    expect(cards(aggregate)).toEqual(cards(perDocument));
    expect(aggregate.totalEstimatedCost).toBeUndefined();
    expect(aggregate.coverage).toEqual({
      documentCount: 1,
      measuredDocumentCount: 0,
      unknownDocumentCount: 1,
    });
  });

  it("leaves a recipient unknown when an allocated copy's share carries tokens no price covers", async () => {
    const seed = await seedOrganization();
    const issue = await seedIssue(seed);
    const { copyId } = await seedSameOrganizationCopy(
      seed.organizationId,
      seed.userId,
      issue.sessionId
    );
    await seedSessionUsage(issue.sessionId, NOW);
    await seedSessionUsage(copyId, NOW);
    await seedAllocation(seed.organizationId, issue.sessionId);
    await seedAllocation(seed.organizationId, copyId);
    await seedStoredShare(
      seed.organizationId,
      { sessionId: issue.sessionId, issueId: issue.issueId },
      "2026-10-01",
      5,
      NOW
    );
    await seedStoredShare(
      seed.organizationId,
      { sessionId: copyId, issueId: issue.issueId },
      "2026-10-01",
      null,
      NOW
    );

    const { aggregate, perDocument } = await bothPaths(seed, [issue.issueId]);

    expect(cards(aggregate)).toEqual(cards(perDocument));
    expect(aggregate.totalEstimatedCost).toBeUndefined();
    expect(aggregate.coverage).toEqual({
      documentCount: 1,
      measuredDocumentCount: 0,
      unknownDocumentCount: 1,
    });
  });
});

function seedOrganization(): Promise<Seed> {
  return seedOrganizationIn(organizations);
}
