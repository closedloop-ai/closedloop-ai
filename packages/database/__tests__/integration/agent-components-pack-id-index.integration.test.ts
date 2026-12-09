import { randomUUID } from "node:crypto";
import {
  AgentComponentKind,
  PLUGIN_CHILD_KINDS,
} from "@repo/api/src/types/agent-component";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";
import {
  requireIndexPredicate,
  requireNonEmptyPlan,
  requireRowsRemovedByFilter,
  requireScanNode,
} from "../test-helpers/explain-plan";
import { settleAll } from "../test-helpers/settle-all";

const COMPONENTS_TABLE = "agent_components";
const INDEX_NAME = "agent_components_org_pack_id_idx";
const ORG_ID = randomUUID();
const COMPUTE_TARGET_ID = randomUUID();

const DECOY_ORG_IDS: readonly string[] = Array.from({ length: 11 }, () =>
  randomUUID()
);
const DECOY_COMPUTE_TARGET_IDS: readonly string[] = DECOY_ORG_IDS.map(() =>
  randomUUID()
);
const ALL_ORG_IDS: readonly string[] = [ORG_ID, ...DECOY_ORG_IDS];
const ALL_COMPUTE_TARGET_IDS: readonly string[] = [
  COMPUTE_TARGET_ID,
  ...DECOY_COMPUTE_TARGET_IDS,
];

const ORG_POPULATION: readonly (readonly [string, number])[] = [
  [AgentComponentKind.Skill, 947],
  [AgentComponentKind.Command, 122],
  [AgentComponentKind.Subagent, 307],
  [AgentComponentKind.Mcp, 12],
  [AgentComponentKind.Plugin, 32],
  [AgentComponentKind.Tool, 500],
  [AgentComponentKind.Hook, 300],
  [AgentComponentKind.Orchestration, 168],
];

const REQUESTED_PACK_IDS: readonly string[] = Array.from(
  { length: 32 },
  (_, i) => `pack-${i + 1}`
);

const LINKED_PACK_ID = "pack-linked";
const LINKED_CHILD_COUNT = 20;

type ChildRow = {
  id: string;
  component_kind: string;
  component_key: string | null;
  pack_id: string | null;
};

type IndexComparison = { withIndex: ChildRow[]; withoutIndex: ChildRow[] };

describe.skipIf(!process.env.DATABASE_URL)(
  "agent_components (organization_id, pack_id) partial index (integration)",
  () => {
    let ctx: EphemeralDbContext;

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      await seedComponents(ctx);
    }, 120_000);

    afterAll(async () => {
      if (!ctx) {
        return;
      }
      await settleAll(
        [
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "agent_components" WHERE "organization_id" = ANY($1::uuid[])',
              [...ALL_ORG_IDS]
            ),
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "compute_targets" WHERE "id" = ANY($1::uuid[])',
              [...ALL_COMPUTE_TARGET_IDS]
            ),
          () =>
            ctx.prisma.$executeRawUnsafe(
              'DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])',
              [...ALL_ORG_IDS]
            ),
          () => teardownEphemeralDb(ctx),
        ],
        "agent_components index suite teardown failed"
      );
    }, 120_000);

    it("migration 20260812120000 built a PARTIAL two-column index on (organization_id, pack_id)", async () => {
      const rows = await ctx.prisma.$queryRawUnsafe<{ indexdef: string }[]>(
        "SELECT indexdef FROM pg_indexes WHERE tablename = $1 AND indexname = $2",
        COMPONENTS_TABLE,
        INDEX_NAME
      );

      expect(rows).toHaveLength(1);
      const def = rows[0].indexdef;
      expect(def).toContain("(organization_id, pack_id)");
      expect(def).toContain("WHERE (pack_id IS NOT NULL)");
      expect(def).not.toContain("UNIQUE");
    });

    it("plans the zero-match child-inventory join through the index instead of the org partition", async () => {
      const plan = await explain(ctx, REQUESTED_PACK_IDS);

      expect(plan).toContain(INDEX_NAME);
      const scan = requireScanNode(plan, COMPONENTS_TABLE);
      const indexCond = requireIndexPredicate(plan, COMPONENTS_TABLE);
      expect(indexCond).toContain("pack_id");
      expect(indexCond).toContain("organization_id");
      expect(requireRowsRemovedByFilter(scan)).toBeLessThanOrEqual(
        REQUESTED_PACK_IDS.length
      );
    });

    it("returns an identical zero-match result set with and without the index", async () => {
      const { withIndex, withoutIndex } = await compareWithAndWithoutIndex(
        ctx,
        REQUESTED_PACK_IDS
      );

      expect(withIndex).toEqual([]);
      expect(withIndex).toEqual(withoutIndex);
    });

    it("returns an identical non-empty result set with and without the index", async () => {
      const { withIndex, withoutIndex } = await compareWithAndWithoutIndex(
        ctx,
        [LINKED_PACK_ID]
      );

      expect(withIndex).toHaveLength(LINKED_CHILD_COUNT);
      expect(withIndex).toEqual(withoutIndex);
      expect(
        withIndex.every((r) =>
          PLUGIN_CHILD_KINDS.some((kind) => kind === r.component_kind)
        )
      ).toBe(true);
    });
  }
);

const JOIN_SQL = `SELECT id::text AS id, component_kind, component_key, pack_id
  FROM agent_components
  WHERE organization_id = $1::uuid
    AND pack_id = ANY($2::text[])
    AND component_kind = ANY($3::text[])
    AND component_key IS NOT NULL`;

const JOIN_SQL_ORDERED = `${JOIN_SQL} ORDER BY id`;

async function seedComponents(ctx: EphemeralDbContext): Promise<void> {
  for (const orgId of ALL_ORG_IDS) {
    await ctx.prisma.organization.create({
      data: {
        id: orgId,
        clerkId: `iss6104-${orgId}`,
        name: `iss6104-${orgId}`,
        slug: `iss6104-${orgId}`,
      },
    });
  }

  for (const [index, targetId] of ALL_COMPUTE_TARGET_IDS.entries()) {
    await ctx.prisma.computeTarget.create({
      data: {
        id: targetId,
        organizationId: ALL_ORG_IDS[index],
        userId: ctx.userId,
        machineName: `iss6104-${targetId}`,
        platform: "darwin",
      },
    });
  }

  for (const [index, orgId] of ALL_ORG_IDS.entries()) {
    const computeTargetId = ALL_COMPUTE_TARGET_IDS[index];

    for (const [kind, count] of ORG_POPULATION) {
      await insertComponents(ctx, {
        orgId,
        computeTargetId,
        kind,
        count,
        packIdExpr:
          kind === AgentComponentKind.Plugin ? "'pack-' || g::text" : "NULL",
      });
    }

    await insertComponents(ctx, {
      orgId,
      computeTargetId,
      kind: AgentComponentKind.Skill,
      count: LINKED_CHILD_COUNT,
      packIdExpr: `'${LINKED_PACK_ID}'`,
      externalPrefix: "linked",
    });
  }

  await ctx.prisma.$executeRawUnsafe(`ANALYZE ${COMPONENTS_TABLE}`);
}

async function insertComponents(
  ctx: EphemeralDbContext,
  opts: {
    orgId: string;
    computeTargetId: string;
    kind: string;
    count: number;
    packIdExpr: string;
    externalPrefix?: string;
  }
): Promise<void> {
  const prefix = opts.externalPrefix ?? "seed";
  await ctx.prisma.$executeRawUnsafe(
    `INSERT INTO agent_components
       (id, organization_id, compute_target_id, component_kind,
        external_component_id, component_key, pack_id, created_at, updated_at)
     SELECT gen_random_uuid(), $1::uuid, $2::uuid, $3,
            $4 || '-' || $3 || '-' || g::text,
            $3 || '-key-' || g::text,
            ${opts.packIdExpr},
            now(), now()
     FROM generate_series(1, $5::int) AS g`,
    opts.orgId,
    opts.computeTargetId,
    opts.kind,
    `${prefix}-${opts.orgId}`,
    opts.count
  );
}

async function explain(
  ctx: EphemeralDbContext,
  packIds: readonly string[]
): Promise<string> {
  const rows = await ctx.prisma.$queryRawUnsafe<Record<string, string>[]>(
    `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY OFF) ${JOIN_SQL}`,
    ORG_ID,
    [...packIds],
    [...PLUGIN_CHILD_KINDS]
  );
  return requireNonEmptyPlan(
    rows.map((r) => Object.values(r)[0]).join("\n"),
    `EXPLAIN of the child-inventory join for packIds=[${packIds.join(", ")}]`
  );
}

async function compareWithAndWithoutIndex(
  ctx: EphemeralDbContext,
  packIds: readonly string[]
): Promise<{ withIndex: ChildRow[]; withoutIndex: ChildRow[] }> {
  const args = [ORG_ID, [...packIds], [...PLUGIN_CHILD_KINDS]];
  let result: IndexComparison | null = null;

  try {
    await ctx.prisma.$transaction(
      async (tx) => {
        const withIndex = await tx.$queryRawUnsafe<ChildRow[]>(
          JOIN_SQL_ORDERED,
          ...args
        );
        await tx.$executeRawUnsafe(`DROP INDEX "${INDEX_NAME}"`);
        const withoutIndex = await tx.$queryRawUnsafe<ChildRow[]>(
          JOIN_SQL_ORDERED,
          ...args
        );
        result = { withIndex, withoutIndex };
        throw new RollbackSignal();
      },
      { timeout: 30_000 }
    );
  } catch (error) {
    if (!(error instanceof RollbackSignal)) {
      throw error;
    }
  }

  if (result === null) {
    throw new Error(
      `compareWithAndWithoutIndex: the comparison transaction never captured a result for packIds=[${packIds.join(", ")}]`
    );
  }
  return result;
}

class RollbackSignal extends Error {
  constructor() {
    super("iss6104: intentional rollback");
    this.name = "RollbackSignal";
  }
}
