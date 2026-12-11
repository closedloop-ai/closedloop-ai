import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import { describe, expect, it, vi } from "vitest";
import {
  USAGE_WITHOUT_LIVE_INVENTORY_WHERE,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

import {
  detailUsageLaneWheres,
  fetchDetailOrphanUsageLanes,
} from "../detail-usage-reads";

const ORGANIZATION_ID = "org-1";
const KIND = AgentComponentKind.Skill;
const FAMILY_KEY = "deploy";
const FAMILY_ALIAS_KEY = "  Deploy ";
const OTHER_FAMILY_KEY = "publish";
const HASH_A = "hash-a";
const HASH_B = "hash-b";
const HASH_C = "hash-c";
const CONTENT_SCOPE_A = { fingerprint: HASH_A, contentHashes: [HASH_A] };

const UNINSTALLED_AT = new Date("2026-03-01T00:00:00.000Z");

type UsageFixture = {
  id: string;
  agentSessionId: string;
  componentKey: string;
  componentVersionHash: string | null;
  owner: { uninstalledAt: Date | null } | null;
  invocationCount: number;
};

const ROWS: readonly UsageFixture[] = [
  row("orphan-at-a", FAMILY_KEY, HASH_A, null, 5),
  row("orphan-at-b", FAMILY_KEY, HASH_B, null, 7),
  row(
    "tombstoned-at-a",
    FAMILY_KEY,
    HASH_A,
    { uninstalledAt: UNINSTALLED_AT },
    11
  ),
  row("live-at-b", FAMILY_KEY, HASH_B, { uninstalledAt: null }, 13),
  row("live-at-a", FAMILY_KEY, HASH_A, { uninstalledAt: null }, 3),
  row("alias-at-b", FAMILY_ALIAS_KEY, HASH_B, { uninstalledAt: null }, 2),
  row("other-family", OTHER_FAMILY_KEY, HASH_C, null, 101),
];

const FAMILY_SESSION_IDS = [
  "session-alias-at-b",
  "session-live-at-a",
  "session-live-at-b",
  "session-orphan-at-a",
  "session-orphan-at-b",
  "session-tombstoned-at-a",
];
const FAMILY_INVOCATIONS = 41;
const VERSION_A_INVOCATIONS = 19;

describe("used-only detail usage lanes are family-scoped (ISS-10469)", () => {
  it("sums the whole family on a content-hash route, not the addressed version", async () => {
    const db = usageDouble();

    const lanes = await fetchDetailOrphanUsageLanes(
      db,
      ORGANIZATION_ID,
      KIND,
      FAMILY_KEY,
      [FAMILY_KEY],
      CONTENT_SCOPE_A
    );

    expect(sumInvocations(lanes.rows)).toBe(FAMILY_INVOCATIONS);
    expect(sumInvocations(lanes.rows)).not.toBe(VERSION_A_INVOCATIONS);
  });

  it("sums the same family on a legacy name route with no content scope", async () => {
    const db = usageDouble();

    const lanes = await fetchDetailOrphanUsageLanes(
      db,
      ORGANIZATION_ID,
      KIND,
      FAMILY_KEY
    );

    expect(sumInvocations(lanes.rows)).toBe(FAMILY_INVOCATIONS);
  });

  it("admits every family row EXACTLY ONCE across the two lanes", async () => {
    const db = usageDouble();

    const lanes = await fetchDetailOrphanUsageLanes(
      db,
      ORGANIZATION_ID,
      KIND,
      FAMILY_KEY,
      [FAMILY_KEY],
      CONTENT_SCOPE_A
    );

    const ids = lanes.rows.map((r) => r.agentSessionId).sort();
    expect(ids).toEqual(FAMILY_SESSION_IDS);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the nameless content-hash route keyed on its fingerprint", async () => {
    const db = usageDouble();

    const lanes = await fetchDetailOrphanUsageLanes(
      db,
      ORGANIZATION_ID,
      KIND,
      "",
      [],
      CONTENT_SCOPE_A
    );

    expect(lanes.rows.map((r) => r.agentSessionId).sort()).toEqual([
      "session-live-at-a",
      "session-orphan-at-a",
      "session-tombstoned-at-a",
    ]);
  });

  it("excludes a row of another family from every lane", async () => {
    const db = usageDouble();

    const lanes = await fetchDetailOrphanUsageLanes(
      db,
      ORGANIZATION_ID,
      KIND,
      FAMILY_KEY,
      [FAMILY_KEY],
      CONTENT_SCOPE_A
    );

    expect(lanes.rows.map((r) => r.agentSessionId)).not.toContain(
      "session-other-family"
    );
  });
});

describe("used-only lane predicates (ISS-10469)", () => {
  it("gives both arms the SAME identity and differs only on FK liveness", () => {
    const lanes = detailUsageLaneWheres(
      ORGANIZATION_ID,
      KIND,
      FAMILY_KEY,
      [FAMILY_KEY],
      CONTENT_SCOPE_A
    );

    expect(lanes).toHaveLength(2);
    const identity = { componentKeyNormalized: { in: [FAMILY_KEY] } };
    expect(lanes[0]?.AND).toContainEqual(identity);
    expect(lanes[1]?.AND).toContainEqual(identity);
    expect(lanes[0]?.AND).toContainEqual(USAGE_WITHOUT_LIVE_INVENTORY_WHERE);
    expect(lanes[1]?.agentComponent).toEqual({ uninstalledAt: null });
    expect(JSON.stringify(lanes)).not.toContain("componentVersionHash");
  });

  it("keys both arms on the fingerprint when the route resolved no name", () => {
    const lanes = detailUsageLaneWheres(
      ORGANIZATION_ID,
      KIND,
      "",
      [],
      CONTENT_SCOPE_A
    );

    const identity = {
      OR: [
        { componentVersionHash: { in: [HASH_A] } },
        { definitionVersion: { definitionHash: HASH_A } },
      ],
    };
    expect(lanes).toHaveLength(2);
    expect(lanes[0]?.AND).toContainEqual(identity);
    expect(lanes[1]?.AND).toContainEqual(identity);
    expect(JSON.stringify(lanes)).not.toContain("componentKeyNormalized");
  });
});

function row(
  id: string,
  componentKey: string,
  componentVersionHash: string | null,
  owner: { uninstalledAt: Date | null } | null,
  invocationCount: number
): UsageFixture {
  return {
    id,
    agentSessionId: `session-${id}`,
    componentKey,
    componentVersionHash,
    owner,
    invocationCount,
  };
}

function sumInvocations(rows: readonly { invocationCount: number }[]): number {
  return rows.reduce((total, r) => total + r.invocationCount, 0);
}

function usageDouble() {
  return {
    agentComponentSessionUsage: {
      findMany: vi.fn((args: { where?: WhereClause }) =>
        Promise.resolve(
          ROWS.filter((r) => matches(r, args?.where)).map((r) => ({
            ...r,
            harness: null,
            gitBranch: "",
            definitionVersionId: null,
            firstInvokedAt: null,
            lastInvokedAt: null,
          }))
        )
      ),
    },
  } as unknown as Parameters<typeof fetchDetailOrphanUsageLanes>[0];
}

function matches(row: UsageFixture, where: WhereClause | undefined): boolean {
  if (!where) {
    return true;
  }
  return Object.entries(where).every(([field, value]) =>
    matchesTerm(row, field, value)
  );
}

function matchesTerm(
  row: UsageFixture,
  field: string,
  value: unknown
): boolean {
  if (field === "AND") {
    return (value as WhereClause[]).every((clause) => matches(row, clause));
  }
  if (field === "OR") {
    return (value as WhereClause[]).some((clause) => matches(row, clause));
  }
  if (field === "componentKind") {
    return value === KIND;
  }
  if (field === "session") {
    return (
      (value as { artifact: { organizationId: string } }).artifact
        .organizationId === ORGANIZATION_ID
    );
  }
  if (field === "agentComponentId") {
    return value === null && row.owner === null;
  }
  if (field === "agentComponent") {
    return matchesOwner(row, value as { uninstalledAt: unknown });
  }
  if (field === "componentKeyNormalized") {
    return (value as { in: string[] }).in.includes(
      normalizeComponentKey(row.componentKey)
    );
  }
  if (field === "componentVersionHash") {
    return (
      row.componentVersionHash !== null &&
      (value as { in: string[] }).in.includes(row.componentVersionHash)
    );
  }
  if (field === "definitionVersion") {
    return false;
  }
  throw new Error(`unmodelled predicate field: ${field}`);
}

function matchesOwner(
  row: UsageFixture,
  relation: { uninstalledAt: unknown }
): boolean {
  if (row.owner === null) {
    return false;
  }
  if (relation.uninstalledAt === null) {
    return row.owner.uninstalledAt === null;
  }
  return row.owner.uninstalledAt !== null;
}
