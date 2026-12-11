import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mocks as dbMocks } from "@/__tests__/support/agent-sessions/service.test-mocks";
import {
  agentSessionListQuerySchema,
  agentSessionUsageQuerySchema,
} from "../validators";
import { compileSessionSummaryCohorts } from "./session-summary-cohort";

const mocks = vi.hoisted(() => ({ scope: vi.fn(), findMany: vi.fn() }));
vi.mock("../../agent-components/service/component-session-scope", () => ({
  buildComponentSessionScope: mocks.scope,
}));
vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

const organizationId = "11111111-1111-7111-8111-111111111111";
const componentSlug = "subagent::design-critic";
const componentWhere = {
  componentUsages: { some: { componentKeyNormalized: "design-critic" } },
};
const SESSION_A = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION_B = "bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb";
const COPY_OF_B = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";
const COMPONENT_CLAUSE = "sd.artifact_id = ANY(?::uuid[])";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue(componentWhere);
  mocks.findMany.mockResolvedValue([
    { artifactId: SESSION_A, canonicalCopyId: null },
  ]);
  dbMocks.withDb.mockImplementation(
    (
      read: (db: {
        sessionDetail: { findMany: typeof mocks.findMany };
      }) => unknown
    ) => read({ sessionDetail: { findMany: mocks.findMany } })
  );
});

describe("component-scoped Sessions summary cohort", () => {
  it("narrows to the canonical component cohort, conjunctive with the tenant and the list facets", async () => {
    const where = await cohortWhere({
      componentSlug,
      statuses: SESSION_STATUS.INACTIVE,
    });

    expect(mocks.scope).toHaveBeenCalledWith(organizationId, componentSlug);
    expect(mocks.findMany).toHaveBeenCalledWith({
      where: componentWhere,
      select: { artifactId: true, canonicalCopyId: true },
    });
    expect(where.sql).toContain(COMPONENT_CLAUSE);
    expect(where.sql).toContain("a.status IN (?)");
    expect(where.values).toEqual(
      expect.arrayContaining([
        organizationId,
        [SESSION_A],
        SESSION_STATUS.INACTIVE,
      ])
    );
  });

  it("counts a logical session whose only invoking record is a copy (ISS-12817)", async () => {
    mocks.findMany.mockResolvedValue([
      { artifactId: SESSION_A, canonicalCopyId: null },
      { artifactId: COPY_OF_B, canonicalCopyId: SESSION_B },
    ]);

    const where = await cohortWhere({ componentSlug });

    expect(where.values).toContainEqual([SESSION_A, SESSION_B]);
  });

  it("leaves an unscoped request unchanged", async () => {
    const where = await cohortWhere({});

    expect(mocks.scope).not.toHaveBeenCalled();
    expect(dbMocks.withDb).not.toHaveBeenCalled();
    expect(where.sql).not.toContain(COMPONENT_CLAUSE);
  });

  it("propagates a failed scope read rather than widening to the organization", async () => {
    mocks.scope.mockRejectedValue(new Error("scope unavailable"));

    await expect(cohortWhere({ componentSlug })).rejects.toThrow(
      "scope unavailable"
    );
  });

  it.each(["", "  ", "x".repeat(4097)])(
    "rejects an invalid scope at the request boundary",
    (value) => {
      expect(
        agentSessionListQuerySchema.safeParse({ componentSlug: value }).success
      ).toBe(false);
      expect(
        agentSessionUsageQuerySchema.safeParse({ componentSlug: value }).success
      ).toBe(false);
    }
  );
});

async function cohortWhere(params: Record<string, unknown>) {
  const { cohort } = await compileSessionSummaryCohorts({
    organizationId,
    filters: agentSessionUsageQuerySchema.parse(params),
  });
  return cohort.whereSql;
}
