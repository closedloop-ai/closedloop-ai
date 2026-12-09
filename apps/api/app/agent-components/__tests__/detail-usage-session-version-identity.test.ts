import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import {
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import { agentComponentsService } from "../service";

const ORG = "org-1";
const KIND = "mcp_tool";
const KEY = "mcp__closedloop__ping";
const DECOY_KEY = "mcpXXclosedloopYYping";
const SESSION_ID = "sess-1";
const OWN_HASH = "a".repeat(64);
const DECOY_HASH = "d".repeat(64);

type UsageRow = {
  id: string;
  agentSessionId: string;
  componentKey: string;
  componentVersionHash: string;
  definitionVersionId: string | null;
  lastInvokedAt: Date;
};

const VERSION_ROWS: readonly UsageRow[] = [
  {
    id: "u-own",
    agentSessionId: SESSION_ID,
    componentKey: KEY,
    componentVersionHash: OWN_HASH,
    definitionVersionId: null,
    lastInvokedAt: new Date("2026-01-01T00:00:00.000Z"),
  },
  {
    id: "u-decoy",
    agentSessionId: SESSION_ID,
    componentKey: DECOY_KEY,
    componentVersionHash: DECOY_HASH,
    definitionVersionId: null,
    lastInvokedAt: new Date("2026-06-01T00:00:00.000Z"),
  },
];

function fold(value: string): string {
  return value.toLowerCase().trim();
}

function ilikeMatches(pattern: string, value: string): boolean {
  const source = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `^${source.replaceAll("_", ".").replaceAll("%", ".*")}$`,
    "i"
  ).test(value);
}

function matchesIdentity(where: Record<string, unknown>, row: UsageRow) {
  const folded = where.componentKeyNormalized as { in?: string[] } | undefined;
  if (folded?.in) {
    return folded.in.includes(fold(row.componentKey));
  }
  const raw = where.componentKey as { equals?: string } | undefined;
  if (raw?.equals !== undefined) {
    return ilikeMatches(raw.equals, row.componentKey);
  }
  return true;
}

function installDb(usageFindMany: ReturnType<typeof vi.fn>) {
  const db = buildServiceDb({
    agentComponent: {
      findMany: vi.fn().mockResolvedValue([
        buildInventoryRow({
          id: "ac-mcp",
          componentKind: KIND,
          componentKey: KEY,
          name: KEY,
          sessionUsages: [
            {
              agentSessionId: SESSION_ID,
              invocationCount: 3,
              usageComponentKind: KIND,
              usageComponentKey: KEY,
              session: {
                artifactId: SESSION_ID,
                artifact: { organizationId: ORG },
              },
            },
          ],
        }),
      ]),
    },
    agentComponentSessionUsage: { findMany: usageFindMany },
  });
  mocks.withDb.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
  mocks.withDb.tx.mockImplementation((cb: (db: unknown) => unknown) => cb(db));
  return db;
}

function versionAttributionFindMany() {
  return vi.fn((args: { where: Record<string, unknown> }) => {
    const where = args.where ?? {};
    if (!where.agentSessionId) {
      return Promise.resolve([]);
    }
    return Promise.resolve(
      VERSION_ROWS.filter((row) => matchesIdentity(where, row))
        .slice()
        .sort(
          (a, b) =>
            b.lastInvokedAt.getTime() - a.lastInvokedAt.getTime() ||
            a.id.localeCompare(b.id)
        )
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listByArtifactIds.mockResolvedValue([]);
});

describe("per-session version attribution identity (ISS-6756)", () => {
  it("attributes the component's OWN revision, not the ILIKE decoy's", async () => {
    const findMany = versionAttributionFindMany();
    installDb(findMany);

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(KIND, KEY, null)
    );

    expect(detail?.usageSessions).toEqual([
      expect.objectContaining({
        sessionId: SESSION_ID,
        versionHash: OWN_HASH,
      }),
    ]);
  });

  it("asks for the persisted fold, so no ILIKE reaches this lane", async () => {
    const findMany = versionAttributionFindMany();
    installDb(findMany);

    await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(KIND, KEY, null)
    );

    const call = findMany.mock.calls.find(
      ([args]) =>
        (args as { where: Record<string, unknown> }).where?.agentSessionId
    );
    if (!call) {
      throw new Error(
        "no attribution read carried an agentSessionId predicate"
      );
    }
    const where = (call[0] as { where: Record<string, unknown> }).where;
    expect(where.componentKeyNormalized).toEqual({ in: [KEY] });
    expect(where).not.toHaveProperty("componentKey");
    expect(JSON.stringify(where)).not.toContain("insensitive");
  });

  it("asks nothing at all when the route carries no name", async () => {
    const findMany = versionAttributionFindMany();
    installDb(findMany);

    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(KIND, "", null)
    );

    expect(
      detail?.usageSessions?.every((s) => s.versionHash === null) ?? true
    ).toBe(true);
    for (const [args] of findMany.mock.calls) {
      const where = (args as { where?: Record<string, unknown> }).where ?? {};
      expect(where.componentKeyNormalized).not.toEqual({ in: [""] });
    }
  });

  it("the decoy really is admitted by the predicate this replaced", () => {
    expect(ilikeMatches(KEY, DECOY_KEY)).toBe(true);
    expect(fold(DECOY_KEY)).not.toBe(fold(KEY));
  });
});
