import { AgentSessionUsageAttribution } from "@repo/api/src/types/agent-session-usage-attribution";
import { AgentSessionComparisonMode } from "@repo/api/src/types/agent-session-usage-comparison";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { HarnessType } from "@repo/api/src/types/compute-target";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { SessionUsageInput } from "@/app/agent-sessions/service/records";
import { buildUsageSummary } from "@/app/agent-sessions/service/usage-summary";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = new Date("2026-11-17T12:00:00.000Z");
const START = "2026-10-01T00:00:00.000Z";
const END = "2026-10-30T23:59:59.999Z";
const IN_WINDOW = new Date("2026-10-15T09:00:00.000Z");
const IN_PRIOR_WINDOW = new Date("2026-09-15T09:00:00.000Z");
const OUTSIDE_BOTH = new Date("2026-06-01T09:00:00.000Z");
const BULK_MERGED_ROWS = 510;
const SUBSCRIPTION_MODES = ["pro", "max_5x", "max_20x"] as const;

const Repo = {
  Shared: "acme/shared-event",
  OwnedElsewhere: "acme/owned-elsewhere",
  Unpriced: "acme/unpriced",
  NullCostOnly: "acme/null-cost-only",
  NearBound: "acme/near-bound",
  OutsideBoth: "acme/outside-both",
  Codex: "acme/codex",
  Bulk: "acme/bulk",
} as const;

const MAX_EVENT_COST = "99999999.999999";
const NEAR_BOUND_TOKENS = 4_000_000_000_000_000_000n;

const organizations = createCommittedTestOrganizationTracker();

type World = {
  organizationId: string;
  ownerId: string;
  assigneeIds: [string, string];
  targets: [string, string, string];
};

type SeedEvent = { id: string; input: bigint; cost: string | null };

type SeedSession = {
  target: string;
  externalSessionId: string;
  at: Date;
  cost: string | null;
  billingMode?: string | null;
  repo: string;
  harness?: string;
  assigneeId?: string | null;
  events?: SeedEvent[];
  models?: { model: string; cost: string }[];
};

const SHAPES: [string, (world: World) => SessionUsageInput][] = [
  [
    "lenses withheld with the comparison, part A's early path",
    (world) =>
      currentInput(world, {
        attribution: AgentSessionUsageAttribution.Omit,
        comparison: AgentSessionComparisonMode.Prior,
      }),
  ],
  [
    "lenses published with the comparison",
    (world) =>
      currentInput(world, { comparison: AgentSessionComparisonMode.Prior }),
  ],
  [
    "a Harness filter with lenses withheld",
    (world) =>
      currentInput(world, {
        attribution: AgentSessionUsageAttribution.Omit,
        harnesses: [HarnessType.Claude],
      }),
  ],
  [
    "all time with lenses withheld",
    (world) => ({
      organizationId: world.organizationId,
      filters: {
        quality: "all",
        attribution: AgentSessionUsageAttribution.Omit,
      },
    }),
  ],
];

describeIfDb(
  "ISS-13719 usage summary with and without the window statistics",
  () => {
    let world: World;
    const withStatistics = new Map<string, string>();
    const withoutStatistics = new Map<string, string>();

    beforeAll(async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      world = await seedWorld();
      await withDb(
        (db) => db.$executeRaw`ANALYZE "artifacts", "session_detail"`
      );
      for (const [name, input] of SHAPES) {
        withStatistics.set(
          name,
          JSON.stringify(await buildUsageSummary(input(world)))
        );
      }
      await withDb(async (db) => {
        await db.$executeRaw`DROP STATISTICS "session_detail_logical_last_activity_stat"`;
        await db.$executeRaw`ANALYZE "session_detail"`;
      });
      try {
        for (const [name, input] of SHAPES) {
          withoutStatistics.set(
            name,
            JSON.stringify(await buildUsageSummary(input(world)))
          );
        }
      } finally {
        await withDb(async (db) => {
          await db.$executeRaw`CREATE STATISTICS "session_detail_logical_last_activity_stat"
          ON (COALESCE("merged_last_activity_at", "last_activity_at"))
          FROM "session_detail"`;
          await db.$executeRaw`ANALYZE "session_detail"`;
        });
      }
    });

    afterAll(async () => {
      vi.useRealTimers();
      await organizations.cleanup();
    });

    it.each(SHAPES.map(([name]) => name))(
      "publishes a byte-identical summary for %s",
      (name) => {
        const after = withStatistics.get(name);

        expect(after).toBeDefined();
        expect(after).toBe(withoutStatistics.get(name));
      }
    );

    it("folds the fixture's merged rows into the totals", () => {
      const summary = z
        .object({ totalSessions: z.number(), totalInputTokens: z.number() })
        .parse(JSON.parse(withStatistics.get(SHAPES[0][0]) ?? "null"));

      expect(summary.totalSessions).toBe(BULK_MERGED_ROWS + 7);
      expect(summary.totalInputTokens).toBe(
        Number(
          BigInt((BULK_MERGED_ROWS + 7) * 100) +
            BigInt(BULK_MERGED_ROWS * 3) +
            60n +
            50n +
            7n +
            70n +
            2n * NEAR_BOUND_TOKENS
        )
      );
    });
  }
);

function currentInput(
  world: World,
  filters: SessionUsageInput["filters"] = {}
): SessionUsageInput {
  return {
    organizationId: world.organizationId,
    filters: { startDate: START, endDate: END, quality: "all", ...filters },
  };
}

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const [owner, first, second] = await Promise.all([
    createTestUser(organizationId),
    createTestUser(organizationId),
    createTestUser(organizationId),
  ]);
  const targets = await Promise.all(
    ["a", "b", "c"].map((label) =>
      withDb((db) =>
        db.computeTarget.create({
          data: {
            organizationId,
            userId: owner.id,
            machineName: `iss13719-${label}-${v7()}`,
            platform: "darwin",
          },
          select: { id: true },
        })
      )
    )
  );
  const [lower, middle, upper] = targets.map((target) => target.id).sort();
  if (!(lower && middle && upper)) {
    throw new Error("seedWorld created no compute targets");
  }
  const world: World = {
    organizationId,
    ownerId: owner.id,
    assigneeIds: [first.id, second.id],
    targets: [lower, middle, upper],
  };
  await seedSpecialSessions(world);
  await seedBulkMergedRows(world, IN_WINDOW, BULK_MERGED_ROWS);
  await seedBulkMergedRows(world, IN_PRIOR_WINDOW, 20);
  return world;
}

async function seedSpecialSessions(world: World): Promise<void> {
  const [lower, middle, upper] = world.targets;
  const [first, second] = world.assigneeIds;
  const merged = async (
    base: Omit<SeedSession, "target" | "events">,
    copies: { target: string; events: SeedEvent[] }[],
    canonicalEvents: SeedEvent[] = []
  ) => {
    await seedSession(world, {
      ...base,
      target: lower,
      events: canonicalEvents,
    });
    for (const copy of copies) {
      await seedSession(world, { ...base, ...copy });
    }
  };
  await merged(
    {
      externalSessionId: `shared-${v7()}`,
      at: IN_WINDOW,
      cost: "1.000001",
      billingMode: "api",
      repo: Repo.Shared,
      assigneeId: first,
      models: [
        { model: "claude-opus-4", cost: "2.5" },
        { model: "claude-sonnet-4", cost: "2.5" },
      ],
    },
    [
      {
        target: middle,
        events: [
          { id: "e-a", input: 10n, cost: "0.1" },
          { id: "e-b", input: 20n, cost: "0.2" },
        ],
      },
      {
        target: upper,
        events: [
          { id: "e-b", input: 999n, cost: "9" },
          { id: "e-c", input: 30n, cost: null },
        ],
      },
    ],
    [{ id: "e-x", input: 5n, cost: "0.5" }]
  );
  await merged(
    {
      externalSessionId: `owned-${v7()}`,
      at: IN_WINDOW,
      cost: "2",
      billingMode: SUBSCRIPTION_MODES[0],
      repo: Repo.OwnedElsewhere,
      assigneeId: second,
    },
    [{ target: middle, events: [{ id: "e-1", input: 40n, cost: "0.4" }] }],
    [{ id: "e-1", input: 40n, cost: "0.4" }]
  );
  await merged(
    {
      externalSessionId: `unpriced-${v7()}`,
      at: IN_WINDOW,
      cost: null,
      billingMode: SUBSCRIPTION_MODES[1],
      repo: Repo.Unpriced,
    },
    [{ target: middle, events: [{ id: "e-u", input: 50n, cost: "5" }] }]
  );
  await merged(
    {
      externalSessionId: `null-cost-${v7()}`,
      at: IN_WINDOW,
      cost: "3",
      billingMode: SUBSCRIPTION_MODES[2],
      repo: Repo.NullCostOnly,
    },
    [{ target: middle, events: [{ id: "e-n", input: 7n, cost: null }] }]
  );
  await merged(
    {
      externalSessionId: `near-bound-${v7()}`,
      at: IN_WINDOW,
      cost: MAX_EVENT_COST,
      billingMode: "api",
      repo: Repo.NearBound,
    },
    [
      {
        target: middle,
        events: [
          { id: "e-big-1", input: NEAR_BOUND_TOKENS, cost: MAX_EVENT_COST },
          { id: "e-big-2", input: NEAR_BOUND_TOKENS, cost: MAX_EVENT_COST },
        ],
      },
    ]
  );
  await merged(
    {
      externalSessionId: `outside-${v7()}`,
      at: OUTSIDE_BOTH,
      cost: "4",
      repo: Repo.OutsideBoth,
    },
    [{ target: middle, events: [{ id: "e-o", input: 60n, cost: "0.6" }] }]
  );
  await merged(
    {
      externalSessionId: `codex-${v7()}`,
      at: IN_WINDOW,
      cost: "5",
      harness: HarnessType.Codex,
      repo: Repo.Codex,
    },
    [{ target: middle, events: [{ id: "e-k", input: 70n, cost: "0.7" }] }]
  );
  await seedSession(world, {
    target: lower,
    externalSessionId: `no-copy-${v7()}`,
    at: IN_WINDOW,
    cost: "6",
    billingMode: SUBSCRIPTION_MODES[0],
    repo: Repo.Shared,
  });
}

async function seedSession(world: World, session: SeedSession): Promise<void> {
  await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.Session,
        name: `iss13719-${session.externalSessionId}`,
        status: SESSION_STATUS.INACTIVE,
        createdById: world.ownerId,
        assigneeId: session.assigneeId ?? world.ownerId,
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId: world.organizationId,
        artifactId: artifact.id,
        computeTargetId: session.target,
        externalSessionId: session.externalSessionId,
        harness: session.harness ?? HarnessType.Claude,
        sessionStartedAt: session.at,
        sessionUpdatedAt: session.at,
        lastActivityAt: session.at,
        estimatedCost:
          session.cost === null ? null : new Prisma.Decimal(session.cost),
        billingMode: session.billingMode ?? null,
        repositoryFullName: session.repo,
        inputTokens: 100n,
      },
      select: { artifactId: true },
    });
    await db.agentSessionTokenEvent.createMany({
      data: (session.events ?? []).map((event) => ({
        id: v7(),
        agentSessionId: artifact.id,
        externalEventId: event.id,
        model: "claude-opus-4",
        inputTokens: event.input,
        estimatedCost:
          event.cost === null ? null : new Prisma.Decimal(event.cost),
        eventCreatedAt: session.at,
      })),
    });
    await db.agentSessionTokenUsage.createMany({
      data: (session.models ?? []).map((usage) => ({
        agentSessionId: artifact.id,
        model: usage.model,
        inputTokens: 1n,
        estimatedCost: new Prisma.Decimal(usage.cost),
      })),
    });
  });
}

async function seedBulkMergedRows(
  world: World,
  at: Date,
  count: number
): Promise<void> {
  const [lower, middle] = world.targets;
  const prefix = `bulk-${v7()}`;
  const canonicalIds = Array.from({ length: count }, () => v7());
  const copyIds = Array.from({ length: count }, () => v7());
  const eventIds = Array.from({ length: count }, () => v7());
  const modes = [...SUBSCRIPTION_MODES];
  await withDb(async (db) => {
    await db.$executeRaw`
      INSERT INTO artifacts (id, organization_id, type, name, status, created_by_id, assignee_id, created_at, updated_at)
      SELECT id, ${world.organizationId}::uuid, ${ArtifactType.Session}::"ArtifactType",
             ${prefix} || '-' || ord, ${SESSION_STATUS.INACTIVE}, ${world.ownerId}::uuid, ${world.ownerId}::uuid, now(), now()
        FROM unnest(${[...canonicalIds, ...copyIds]}::uuid[]) WITH ORDINALITY AS seeded(id, ord)`;
    for (const [ids, target] of [
      [canonicalIds, lower],
      [copyIds, middle],
    ] as const) {
      await db.$executeRaw`
        INSERT INTO session_detail (artifact_id, organization_id, compute_target_id, external_session_id, harness,
               session_started_at, session_updated_at, last_activity_at, updated_at,
               estimated_cost, billing_mode, repository_full_name, input_tokens)
        SELECT id, ${world.organizationId}::uuid, ${target}::uuid, ${prefix} || '-' || ord, ${HarnessType.Claude},
               ${at}, ${at}, ${at}, now(),
               1.5, (${modes}::text[])[(1 + ord % 3)::int], ${Repo.Bulk}, 100
          FROM unnest(${ids}::uuid[]) WITH ORDINALITY AS seeded(id, ord)`;
    }
    await db.$executeRaw`
      INSERT INTO agent_session_token_events (id, agent_session_id, external_event_id, model, input_tokens,
             estimated_cost, event_created_at)
      SELECT seeded.event_id, seeded.copy_id, 'bulk-event', 'claude-opus-4', 3, 0.000001, ${at}
        FROM unnest(${eventIds}::uuid[], ${copyIds}::uuid[]) AS seeded(event_id, copy_id)`;
  });
}
