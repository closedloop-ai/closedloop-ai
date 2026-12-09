import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
  SourceOccurrenceType: { repository: "repository", local: "local" },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import {
  isOrphanUsageRead,
  type OrphanUsageShape,
  resolveOrphanUsageGroupBy,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { agentComponentsService } from "../service";

const ORG = "org-iss-4965";
const KIND = AgentComponentKind.Skill;
const KEY = "deploy";
const INVENTORY_ID = "ac-deploy";
const COARSE_HASH = "c".repeat(64);
const REDACTED_FINGERPRINT = "e".repeat(64);
const RAW_USAGE_DIGEST = "d".repeat(64);
const INVOCATIONS = 5;

type UsageLane = "fk" | "orphan";

const FK_USAGE_GROUP = {
  agentComponentId: INVENTORY_ID,
  componentKind: KIND,
  componentKey: KEY,
  agentSessionId: "sess-1",
  gitBranch: "",
  harness: null,
  componentVersionHash: RAW_USAGE_DIGEST,
  definitionVersionId: null,
  _sum: { invocationCount: INVOCATIONS, errorCount: 0 },
  _max: { lastInvokedAt: null },
};

const ORPHAN_USAGE_ROW: OrphanUsageShape = {
  agentSessionId: "sess-1",
  componentKind: KIND,
  componentKey: KEY,
  invocationCount: INVOCATIONS,
  componentVersionHash: RAW_USAGE_DIGEST,
  definitionVersionId: null,
};

function installDb(lane: UsageLane) {
  const db = buildServiceDb({
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([
        buildInventoryRow({
          id: INVENTORY_ID,
          organizationId: ORG,
          componentKind: KIND,
          componentKey: KEY,
          name: KEY,
          contentHash: COARSE_HASH,
        }),
      ]),
    },
    agentComponentVersion: {
      findMany: vi.fn((args: { where?: Record<string, unknown> }) =>
        Promise.resolve(
          args.where?.definitionVersionId
            ? [
                {
                  componentKind: KIND,
                  componentKey: KEY,
                  contentHash: COARSE_HASH,
                  usageScopeHash: RAW_USAGE_DIGEST,
                  definitionVersion: { definitionHash: REDACTED_FINGERPRINT },
                },
              ]
            : []
        )
      ),
    },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn(
        (args: { by?: string[]; where?: WhereClause; take?: number }) => {
          if (isOrphanUsageRead(args.where)) {
            return Promise.resolve(
              lane === "orphan"
                ? resolveOrphanUsageGroupBy([ORPHAN_USAGE_ROW], args)
                : []
            );
          }
          return Promise.resolve(lane === "fk" ? [FK_USAGE_GROUP] : []);
        }
      ),
    },
  });
  mocks.withDb.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
  mocks.withDb.tx.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listByArtifactIds.mockResolvedValue([]);
});

describe("ISS-4965: a redacted revision in the org population", () => {
  it.each(["fk", "orphan"] as const)(
    "routes %s usage stamped with the raw digest into the revision's own bucket",
    async (lane) => {
      installDb(lane);

      const list = await agentComponentsService.listForOrg(ORG, {
        limit: 50,
        offset: 0,
      });

      const rows = list.items.filter((item) => item.kind === KIND);
      expect(rows).toHaveLength(1);
      expect(rows[0].versionId).toBe(REDACTED_FINGERPRINT);
      expect(rows[0].versionCount).toBeUndefined();
      expect(rows[0].invocations).toBe(INVOCATIONS);
    }
  );
});
