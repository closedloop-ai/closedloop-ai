import { randomUUID } from "node:crypto";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { withDb } from "@repo/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  countPredicateBindParameters,
  POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS,
} from "@/lib/postgres-bind-parameters";
import { loadUsageGroupsForInventory } from "./org-population";
import { usageSearchWhere } from "./org-population-reads";
import {
  BIND_PARAMETERS_RESERVED_PER_STATEMENT,
  INVENTORY_USAGE_ID_CHUNK_SIZE,
} from "./usage-bind-budget";

const ORG_ID = randomUUID();
const USER_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();
const SESSION_ID = randomUUID();

const SEARCH = "iss7271";
const KINDS = [
  AgentComponentKind.Skill,
  AgentComponentKind.Command,
  AgentComponentKind.Subagent,
] as const;

const NAME_MATCHED_IDENTITY_COUNT = 1200;

const INVENTORY_ID_COUNT = INVENTORY_USAGE_ID_CHUNK_SIZE + 12;

const KEY_MATCH_KEY = `${SEARCH}-key-contains-the-search-term`;
const NAME_MATCH_KEY = "readmitted-by-a-name-matched-arm";
const UNMATCHED_KEY = "matched-by-no-arm-of-the-facet";
const WRONG_KIND_KEY = `${SEARCH}-key-under-an-unrequested-kind`;

const KEY_MATCH_ID = randomUUID();
const NAME_MATCH_ID = randomUUID();
const UNMATCHED_ID = randomUUID();
const WRONG_KIND_ID = randomUUID();

const KEY_MATCH_INVOCATIONS = 7;
const NAME_MATCH_INVOCATIONS = 11;

const NAME_MATCHED_IDENTITIES = [
  ...Array.from({ length: NAME_MATCHED_IDENTITY_COUNT - 1 }, (_unused, i) => ({
    kind: AgentComponentKind.Skill as string,
    key: `${SEARCH}-filler-identity-${i}`,
  })),
  { kind: AgentComponentKind.Skill as string, key: NAME_MATCH_KEY },
];

const SEARCH_FACET = {
  search: SEARCH,
  nameMatchedIdentities: NAME_MATCHED_IDENTITIES,
};

function inventoryIds(): string[] {
  const absent = Array.from({ length: INVENTORY_ID_COUNT - 4 }, () =>
    randomUUID()
  );
  return [KEY_MATCH_ID, ...absent, UNMATCHED_ID, WRONG_KIND_ID, NAME_MATCH_ID];
}

function facetBindWidth(): number {
  return countPredicateBindParameters({
    ...usageSearchWhere(SEARCH_FACET),
    componentKind: { in: [...KINDS] },
    session: { artifact: { organizationId: ORG_ID } },
  });
}

async function seedUsageRow(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  row: {
    id: string;
    componentKey: string;
    componentKind: string;
    invocationCount: number;
  }
): Promise<void> {
  await db.agentComponent.create({
    data: {
      id: row.id,
      organizationId: ORG_ID,
      computeTargetId: COMPUTE_TARGET_ID,
      componentKind: row.componentKind,
      externalComponentId: `${row.componentKind}:${row.componentKey}`,
      name: row.componentKey,
      componentKey: row.componentKey,
    },
    select: { id: true },
  });
  await db.agentComponentSessionUsage.create({
    data: {
      agentSessionId: SESSION_ID,
      agentComponentId: row.id,
      componentKind: row.componentKind,
      componentKey: row.componentKey,
      invocationCount: row.invocationCount,
      lastInvokedAt: new Date("2026-01-01T00:00:00Z"),
    },
    select: { id: true },
  });
}

describe.skipIf(!process.env.DATABASE_URL)(
  "the FK usage rollup under a broad facet, against real Postgres (ISS-7271)",
  () => {
    beforeAll(async () => {
      await withDb(async (db) => {
        await db.organization.create({
          data: {
            id: ORG_ID,
            clerkId: `clerk_org_${ORG_ID}`,
            name: "ISS-7271 facet bind budget org",
            slug: `iss7271-facet-bind-budget-${ORG_ID}`,
          },
          select: { id: true },
        });
        await db.user.create({
          data: {
            id: USER_ID,
            organizationId: ORG_ID,
            clerkId: `clerk_user_${USER_ID}`,
            email: "iss7271.facet.bind.budget@example.com",
          },
          select: { id: true },
        });
        await db.computeTarget.create({
          data: {
            id: COMPUTE_TARGET_ID,
            organizationId: ORG_ID,
            userId: USER_ID,
            machineName: "iss7271-facet-bind-budget",
            platform: "darwin",
          },
          select: { id: true },
        });
        await db.artifact.create({
          data: {
            id: SESSION_ID,
            organizationId: ORG_ID,
            type: "SESSION",
            name: "ISS-7271 facet bind budget session",
            slug: `iss7271-facet-bind-budget-session-${SESSION_ID}`,
            status: "active",
          },
          select: { id: true },
        });
        await db.sessionDetail.create({
          data: {
            organizationId: ORG_ID,
            artifactId: SESSION_ID,
            computeTargetId: COMPUTE_TARGET_ID,
            externalSessionId: `ext-${SESSION_ID}`,
            harness: "claude",
            sessionStartedAt: new Date("2026-01-01T00:00:00Z"),
            sessionUpdatedAt: new Date("2026-01-01T01:00:00Z"),
            lastActivityAt: new Date("2026-01-01T01:00:00Z"),
          },
          select: { artifactId: true },
        });

        await seedUsageRow(db, {
          id: KEY_MATCH_ID,
          componentKey: KEY_MATCH_KEY,
          componentKind: AgentComponentKind.Skill,
          invocationCount: KEY_MATCH_INVOCATIONS,
        });
        await seedUsageRow(db, {
          id: NAME_MATCH_ID,
          componentKey: NAME_MATCH_KEY,
          componentKind: AgentComponentKind.Skill,
          invocationCount: NAME_MATCH_INVOCATIONS,
        });
        await seedUsageRow(db, {
          id: UNMATCHED_ID,
          componentKey: UNMATCHED_KEY,
          componentKind: AgentComponentKind.Skill,
          invocationCount: 13,
        });
        await seedUsageRow(db, {
          id: WRONG_KIND_ID,
          componentKey: WRONG_KIND_KEY,
          componentKind: AgentComponentKind.Hook,
          invocationCount: 17,
        });
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.agentComponentSessionUsage.deleteMany({
          where: { agentSessionId: SESSION_ID },
        });
        await db.sessionDetail.deleteMany({
          where: { artifactId: SESSION_ID },
        });
        await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
        await db.agentComponent.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.computeTarget.deleteMany({
          where: { organizationId: ORG_ID },
        });
        await db.user.deleteMany({ where: { organizationId: ORG_ID } });
        await db.organization.deleteMany({ where: { id: ORG_ID } });
      });
    });

    it("asks for a statement the pre-ISS-7271 reserve could not have fitted", () => {
      expect(facetBindWidth()).toBeGreaterThan(
        BIND_PARAMETERS_RESERVED_PER_STATEMENT
      );
      expect(INVENTORY_USAGE_ID_CHUNK_SIZE + facetBindWidth()).toBeGreaterThan(
        POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS
      );
      expect(INVENTORY_ID_COUNT).toBeGreaterThan(
        INVENTORY_USAGE_ID_CHUNK_SIZE - facetBindWidth()
      );
    });

    it("returns the complete faceted rollup, both ends of the id list included", async () => {
      const groups = await withDb((db) =>
        loadUsageGroupsForInventory(
          db,
          ORG_ID,
          inventoryIds(),
          {},
          null,
          KINDS,
          SEARCH_FACET
        )
      );

      expect(
        groups
          .map((group) => ({
            componentKey: group.componentKey,
            agentComponentId: group.agentComponentId,
            invocationCount: group._sum.invocationCount,
          }))
          .sort((a, b) =>
            (a.componentKey ?? "").localeCompare(b.componentKey ?? "")
          )
      ).toEqual([
        {
          componentKey: KEY_MATCH_KEY,
          agentComponentId: KEY_MATCH_ID,
          invocationCount: KEY_MATCH_INVOCATIONS,
        },
        {
          componentKey: NAME_MATCH_KEY,
          agentComponentId: NAME_MATCH_ID,
          invocationCount: NAME_MATCH_INVOCATIONS,
        },
      ]);
    });
  }
);
