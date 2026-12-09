import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockWithDb,
  mockWithDbTx,
  mockWithMigratorClient,
  mockListAllBranchNames,
} = vi.hoisted(() => ({
  mockWithDb: vi.fn(),
  mockWithDbTx: vi.fn(),
  mockWithMigratorClient: vi.fn(),
  mockListAllBranchNames: vi.fn(),
}));

vi.mock("@/app/preview-schemas/service/migrator-connection", () => ({
  withMigratorClient: mockWithMigratorClient,
}));

vi.mock("@repo/database", () => ({
  withDb: Object.assign(mockWithDb, { tx: mockWithDbTx }),
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
  },
}));

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@repo/github", () => ({
  listAllBranchNames: mockListAllBranchNames,
}));

import {
  MERGE_QUEUE_REF_PREFIX,
  MERGE_QUEUE_SCHEMA_PREFIX,
} from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { log } from "@repo/observability/log";
import { maxDuration as cronMaxDuration } from "@/app/cron/cleanup-preview-schemas/route";
import { previewSchemaCleanupService } from "@/app/preview-schemas/service";
import {
  getSweepBudgetMs,
  SWEEP_BUDGET_CEILING_MS,
} from "@/app/preview-schemas/service/drop-budget";
import { createPreviewSchemaMocks } from "./preview-schemas-mocks";

const {
  mockQueryRawOnce,
  mockRevalidateRegistry,
  mockObservationReadFailure,
  mockObservationsBatch,
  mockUpsertObservationsBatch,
  mockDropBlockedByRevalidation,
  mockDropContention,
  mockOrphanDropContention,
  mockCleanupStaleObservationsSuccess,
  mockDropSuccess,
  mockGitHubBranches,
  mockListSchemas,
  mockRegistryRow,
} = createPreviewSchemaMocks(
  mockWithDb,
  mockListAllBranchNames,
  mockWithMigratorClient
);

const NOW = new Date("2026-08-06T06:17:00.000Z");
const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_QUEUE_TTL_HOURS = 12;
const SET_LOCK_TIMEOUT_SQL = /^SET LOCAL lock_timeout/;
const SET_STATEMENT_TIMEOUT_SQL = /^SET LOCAL statement_timeout/;
const DROP_SCHEMA_SQL = /^DROP SCHEMA IF EXISTS/;

function queueBranch(prNumber: number): string {
  return `${MERGE_QUEUE_REF_PREFIX}main/pr-${prNumber}-abc1234`;
}

function queueSchema(prNumber: number): string {
  return `${MERGE_QUEUE_SCHEMA_PREFIX}main_pr_${prNumber}_abc1234_0a1b2c3d`;
}

function hoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * HOUR_MS).toISOString();
}

function setEnv(key: string, value: string | undefined): () => void {
  const had = Object.hasOwn(process.env, key);
  const previous = process.env[key];
  if (value === undefined) {
    Reflect.deleteProperty(process.env, key);
  } else {
    process.env[key] = value;
  }
  return () => {
    if (had && previous !== undefined) {
      process.env[key] = previous;
      return;
    }
    Reflect.deleteProperty(process.env, key);
  };
}

const POLICY_ENV_KEYS = [
  "PREVIEW_QUEUE_SCHEMA_TTL_HOURS",
  "PREVIEW_SWEEP_BUDGET_MS",
  "PREVIEW_ORPHAN_GRACE_HOURS",
  "PREVIEW_SCHEMA_TTL_DAYS",
] as const;

let policyEnvRestorers: Array<() => void> = [];

function clearPolicyEnv(): void {
  policyEnvRestorers = POLICY_ENV_KEYS.map((key) => setEnv(key, undefined));
}

function restorePolicyEnv(): void {
  for (const restore of policyEnvRestorers.reverse()) {
    restore();
  }
  policyEnvRestorers = [];
}

describe("runDailySweep — merge-queue TTL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    clearPolicyEnv();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    restorePolicyEnv();
    vi.useRealTimers();
  });

  it("drops a queue schema past the queue TTL even though its branch is still live", async () => {
    const schemaName = queueSchema(4444);
    const branch = queueBranch(4444);

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", branch]);
    mockRegistryRow({ last_seen_at: hoursAgo(13), branch });
    mockDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["ttl-expired"].dropped).toBe(1);
    expect(result.counters["ttl-expired"].kept).toBe(0);
    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.exitCode).toBe(0);
  });

  it("keeps a queue schema still inside the queue TTL", async () => {
    const schemaName = queueSchema(4445);
    const branch = queueBranch(4445);

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", branch]);
    mockRegistryRow({ last_seen_at: hoursAgo(11), branch });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["ttl-expired"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
  });

  it("leaves an ordinary branch preview of the same age alone", async () => {
    mockListSchemas(["preview_feat_add_widget_9f8e7d6c"]);
    mockGitHubBranches(["main", "feat/add-widget"]);
    mockRegistryRow({
      last_seen_at: hoursAgo(13),
      branch: "feat/add-widget",
    });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["ttl-expired"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
  });

  it("drops a queue schema whose registry branch is NULL, classified by name", async () => {
    const schemaName = queueSchema(4446);

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main"]);
    mockRegistryRow({ last_seen_at: hoursAgo(13), branch: null });
    mockDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["ttl-expired"].dropped).toBe(1);
    expect(result.exitCode).toBe(0);
  });

  it("honors PREVIEW_QUEUE_SCHEMA_TTL_HOURS when set", async () => {
    const restore = setEnv("PREVIEW_QUEUE_SCHEMA_TTL_HOURS", "48");
    try {
      const schemaName = queueSchema(4447);
      const branch = queueBranch(4447);

      mockListSchemas([schemaName]);
      mockGitHubBranches(["main", branch]);
      mockRegistryRow({ last_seen_at: hoursAgo(13), branch });
      mockCleanupStaleObservationsSuccess();

      const result = await previewSchemaCleanupService.runDailySweep(7);

      expect(result.counters["ttl-expired"].dropped).toBe(0);
      expect(result.counters["ttl-expired"].kept).toBe(1);
    } finally {
      restore();
    }
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["non-numeric", "soon"],
    ["zero", "0"],
    ["negative", "-4"],
  ])(
    "falls back to the %s-safe default queue TTL when the env var is %s",
    async (_label, raw) => {
      const restore = setEnv("PREVIEW_QUEUE_SCHEMA_TTL_HOURS", raw);
      try {
        const schemaName = queueSchema(4448);
        const branch = queueBranch(4448);

        mockListSchemas([schemaName]);
        mockGitHubBranches(["main", branch]);
        mockRegistryRow({
          last_seen_at: hoursAgo(DEFAULT_QUEUE_TTL_HOURS + 1),
          branch,
        });
        mockDropSuccess();
        mockCleanupStaleObservationsSuccess();

        const result = await previewSchemaCleanupService.runDailySweep(7);

        expect(result.counters["ttl-expired"].dropped).toBe(1);
      } finally {
        restore();
      }
    }
  );
});

describe("runDailySweep — queue schemas and the mass-drop cap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    clearPolicyEnv();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    restorePolicyEnv();
    vi.useRealTimers();
  });

  it("still reaps dead human branches when dead queue schemas outnumber them", async () => {
    const humanSchemas = Array.from(
      { length: 12 },
      (_unused, index) => `preview_human_${index.toString().padStart(2, "0")}`
    );
    const queueSchemas = Array.from({ length: 30 }, (_unused, index) =>
      queueSchema(5000 + index)
    );
    const liveHumanBranches = Array.from(
      { length: 7 },
      (_unused, index) => `feat/live-${index}`
    );

    mockListSchemas([...humanSchemas, ...queueSchemas]);
    mockGitHubBranches(["main", ...liveHumanBranches]);

    for (let index = 0; index < humanSchemas.length; index += 1) {
      mockRegistryRow({
        last_seen_at: hoursAgo(24),
        branch: index < 7 ? `feat/live-${index}` : `feat/deleted-${index}`,
      });
    }
    for (let index = 0; index < queueSchemas.length; index += 1) {
      mockRegistryRow({
        last_seen_at: hoursAgo(2),
        branch: queueBranch(5000 + index),
      });
    }
    for (let index = 0; index < 5; index += 1) {
      mockDropSuccess();
    }
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["orphan-branch"].dropped).toBe(5);
    expect(result.counters["orphan-branch"].kept).toBe(0);
    expect(result.exitCode).toBe(0);
    expect(log.warn).not.toHaveBeenCalledWith(
      "[preview-schema-cleanup] Skipping branch-aware pass: orphan-branch candidates exceed mass-drop cap",
      expect.anything()
    );
  });

  it("never proposes a queue schema as an orphan-branch drop, cap or no cap", async () => {
    const queueSchemas = Array.from({ length: 4 }, (_unused, index) =>
      queueSchema(6000 + index)
    );

    mockListSchemas(["preview_human_live_11112222", ...queueSchemas]);
    mockGitHubBranches(["main", "feat/live"]);
    mockRegistryRow({ last_seen_at: hoursAgo(24), branch: "feat/live" });
    for (let index = 0; index < queueSchemas.length; index += 1) {
      mockRegistryRow({
        last_seen_at: hoursAgo(2),
        branch: queueBranch(6000 + index),
      });
    }
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(5);
  });

  it("excludes queue schemas from the cap denominator it reports", async () => {
    const humanSchemas = Array.from(
      { length: 12 },
      (_unused, index) => `preview_human_${index.toString().padStart(2, "0")}`
    );
    const queueSchemas = Array.from({ length: 3 }, (_unused, index) =>
      queueSchema(7000 + index)
    );

    mockListSchemas([...humanSchemas, ...queueSchemas]);
    mockGitHubBranches([
      "main",
      "feat/live-0",
      "feat/live-1",
      "feat/live-2",
      "feat/live-3",
    ]);
    for (let index = 0; index < humanSchemas.length; index += 1) {
      mockRegistryRow({
        last_seen_at: hoursAgo(24),
        branch: index < 4 ? `feat/live-${index}` : `feat/deleted-${index}`,
      });
    }
    for (let index = 0; index < queueSchemas.length; index += 1) {
      mockRegistryRow({
        last_seen_at: hoursAgo(2),
        branch: queueBranch(7000 + index),
      });
    }
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.counters["orphan-branch"].kept).toBe(8);
    expect(result.counters["ttl-expired"].kept).toBe(7);
    expect(result.exitCode).toBe(0);
    expect(result.summary).toContain("orphan-branch[dropped=0 kept=8");
    expect(log.warn).toHaveBeenCalledWith(
      "[preview-schema-cleanup] Skipping branch-aware pass: orphan-branch candidates exceed mass-drop cap",
      expect.objectContaining({
        branchAwareCandidateCount: 12,
        orphanBranchCandidateCount: 8,
        queuePreviewsExcluded: 3,
      })
    );
  });
});

describe("runDailySweep — DROP time budget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    clearPolicyEnv();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    restorePolicyEnv();
    vi.useRealTimers();
  });

  function mockDropAdvancingClock(byMs: number): void {
    mockQueryRawOnce({
      last_seen_at: new Date(0).toISOString(),
      branch: null,
    });
    mockWithMigratorClient.mockImplementationOnce(
      (fn: (client: unknown) => unknown) =>
        fn({
          query: vi.fn((sql: string) => {
            if (sql.startsWith("DROP SCHEMA")) {
              vi.advanceTimersByTime(byMs);
            }
            return Promise.resolve({ rows: [] });
          }),
        })
    );
  }

  it("stops dropping once the budget is spent and reports the remainder", async () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", "1000");
    try {
      const schemaNames = Array.from(
        { length: 10 },
        (_unused, index) => `preview_stale_${index.toString().padStart(2, "0")}`
      );

      mockListSchemas(schemaNames);
      mockGitHubBranches(["main"]);
      for (const _schemaName of schemaNames) {
        mockRegistryRow({ last_seen_at: hoursAgo(10 * 24), branch: null });
      }
      for (let index = 0; index < 3; index += 1) {
        mockDropAdvancingClock(400);
      }
      mockCleanupStaleObservationsSuccess();

      const result = await previewSchemaCleanupService.runDailySweep(7);

      expect(result.counters["ttl-expired"].dropped).toBe(3);
      expect(result.counters.deferredDrops).toBe(7);
      expect(result.exitCode).toBe(0);
      expect(result.summary).toContain("deferred=7");
    } finally {
      restore();
    }
  });

  it("shares one budget across every drop path, not one per path", async () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", "500");
    try {
      const staleSchemas = ["preview_stale_a1b2c3d4", "preview_stale_e5f6a7b8"];
      const orphanSchemas = ["preview_orph_11112222", "preview_orph_33334444"];

      mockListSchemas([...staleSchemas, ...orphanSchemas]);
      mockGitHubBranches(["main"]);
      for (const _schemaName of staleSchemas) {
        mockRegistryRow({ last_seen_at: hoursAgo(10 * 24), branch: null });
      }
      for (const _schemaName of orphanSchemas) {
        mockRegistryRow(null);
      }
      mockDropAdvancingClock(600);
      mockObservationsBatch(
        orphanSchemas.map((schema_name) => ({
          schema_name,
          first_observed_at: new Date(
            NOW.getTime() - 72 * HOUR_MS
          ).toISOString(),
        }))
      );
      mockUpsertObservationsBatch();
      mockCleanupStaleObservationsSuccess();

      const result = await previewSchemaCleanupService.runDailySweep(7);

      expect(result.counters["ttl-expired"].dropped).toBe(1);
      expect(result.counters.orphan.dropped).toBe(0);
      expect(result.counters.deferredDrops).toBe(3);
      expect(result.exitCode).toBe(0);
    } finally {
      restore();
    }
  });

  it("resumes the remainder on the next sweep", async () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", "1000");
    try {
      const schemaNames = ["preview_stale_aaaa1111", "preview_stale_bbbb2222"];

      mockListSchemas(schemaNames);
      mockGitHubBranches(["main"]);
      for (const _schemaName of schemaNames) {
        mockRegistryRow({ last_seen_at: hoursAgo(10 * 24), branch: null });
      }
      mockDropAdvancingClock(1200);
      mockCleanupStaleObservationsSuccess();

      const first = await previewSchemaCleanupService.runDailySweep(7);
      expect(first.counters["ttl-expired"].dropped).toBe(1);
      expect(first.counters.deferredDrops).toBe(1);

      mockListSchemas([schemaNames[1]]);
      mockGitHubBranches(["main"]);
      mockRegistryRow({ last_seen_at: hoursAgo(10 * 24), branch: null });
      mockDropSuccess();
      mockCleanupStaleObservationsSuccess();

      const second = await previewSchemaCleanupService.runDailySweep(7);
      expect(second.counters["ttl-expired"].dropped).toBe(1);
      expect(second.counters.deferredDrops).toBe(0);
    } finally {
      restore();
    }
  });

  it("defaults to a budget that leaves headroom under the cron's maxDuration", async () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", undefined);
    try {
      const schemaNames = ["preview_stale_cccc3333", "preview_stale_dddd4444"];

      mockListSchemas(schemaNames);
      mockGitHubBranches(["main"]);
      for (const _schemaName of schemaNames) {
        mockRegistryRow({ last_seen_at: hoursAgo(10 * 24), branch: null });
      }
      mockDropAdvancingClock(cronMaxDuration * 1000);
      mockCleanupStaleObservationsSuccess();

      const result = await previewSchemaCleanupService.runDailySweep(7);

      expect(result.counters["ttl-expired"].dropped).toBe(1);
      expect(result.counters.deferredDrops).toBe(1);
      expect(cronMaxDuration).toBe(300);
    } finally {
      restore();
    }
  });
});

describe("runDryRun — parity with the sweep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    clearPolicyEnv();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    restorePolicyEnv();
    vi.useRealTimers();
  });

  it("reports a past-TTL queue schema as a would-drop, issuing no DROP", async () => {
    const schemaName = queueSchema(8000);
    const branch = queueBranch(8000);

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", branch]);
    mockRegistryRow({ last_seen_at: hoursAgo(13), branch });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropStale).toEqual([schemaName]);
    expect(result.wouldDropOrphanBranch).toEqual([]);
    expect(mockWithDb).toHaveBeenCalledTimes(2);
  });

  it("reports candidates the mass-drop cap withheld instead of showing nothing", async () => {
    const humanSchemas = Array.from(
      { length: 12 },
      (_unused, index) => `preview_human_${index.toString().padStart(2, "0")}`
    );

    mockListSchemas(humanSchemas);
    mockGitHubBranches([
      "main",
      "feat/live-0",
      "feat/live-1",
      "feat/live-2",
      "feat/live-3",
    ]);
    for (let index = 0; index < humanSchemas.length; index += 1) {
      mockRegistryRow({
        last_seen_at: hoursAgo(24),
        branch: index < 4 ? `feat/live-${index}` : `feat/deleted-${index}`,
      });
    }

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphanBranch).toEqual([]);
    expect(result.withheldByMassDropCap).toHaveLength(8);
    expect(result.keptActive).toHaveLength(4);
    expect(result.summary).toContain("withheld-by-mass-drop-cap=8");
  });

  it("applies no time budget — a dry-run issues no DROPs to bound", async () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", "1");
    try {
      const schemaNames = Array.from(
        { length: 6 },
        (_unused, index) => `preview_stale_${index.toString().padStart(2, "0")}`
      );

      mockListSchemas(schemaNames);
      mockGitHubBranches(["main"]);
      for (const _schemaName of schemaNames) {
        mockRegistryRow({ last_seen_at: hoursAgo(10 * 24), branch: null });
      }

      const result = await previewSchemaCleanupService.runDryRun(7);

      expect(result.wouldDropStale).toHaveLength(6);
      expect(result.counters.deferredDrops).toBe(0);
    } finally {
      restore();
    }
  });
});

describe("runDailySweep — drop safety", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    clearPolicyEnv();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    restorePolicyEnv();
    vi.useRealTimers();
  });

  it("does not drop a schema that was re-registered between classification and the DROP", async () => {
    const schemaName = queueSchema(9100);
    const branch = queueBranch(9100);

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", branch]);
    mockRegistryRow({ last_seen_at: hoursAgo(13), branch });
    mockDropBlockedByRevalidation(hoursAgo(0));
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["ttl-expired"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(0);
  });

  it("does not drop an orphan that gained a registry row since classification", async () => {
    const schemaName = "preview_orph_late_reg_1234";

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main"]);
    mockRegistryRow(null);
    mockObservationsBatch([
      {
        schema_name: schemaName,
        first_observed_at: new Date(NOW.getTime() - 72 * HOUR_MS).toISOString(),
      },
    ]);
    mockUpsertObservationsBatch();
    mockRevalidateRegistry({ last_seen_at: hoursAgo(0), branch: "feat/new" });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters.orphan.dropped).toBe(0);
    expect(result.counters.orphan.kept).toBe(1);
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
  });

  it("fails closed: an unverifiable registry read skips the drop rather than risking it", async () => {
    const schemaName = queueSchema(9101);
    const branch = queueBranch(9101);

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", branch]);
    mockRegistryRow({ last_seen_at: hoursAgo(13), branch });
    mockObservationReadFailure("connection reset during re-verification");
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["ttl-expired"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
  });

  it.each([
    ["55P03", "adapter-pg"],
    ["57014", "adapter-pg"],
    ["55P03", "prisma-raw"],
    ["57014", "prisma-raw"],
    ["55P03", "direct"],
    ["57014", "direct"],
  ] as const)(
    "treats a busy schema (SQLSTATE %s, %s error shape) as kept, not errored, so it cannot page",
    async (sqlState, shape) => {
      const schemaName = queueSchema(9102);
      const branch = queueBranch(9102);

      mockListSchemas([schemaName]);
      mockGitHubBranches(["main", branch]);
      mockRegistryRow({ last_seen_at: hoursAgo(13), branch });
      mockDropContention(sqlState, shape);
      mockCleanupStaleObservationsSuccess();

      const result = await previewSchemaCleanupService.runDailySweep(7);

      expect(result.counters["ttl-expired"].dropped).toBe(0);
      expect(result.counters["ttl-expired"].errored).toBe(0);
      expect(result.counters["ttl-expired"].kept).toBe(1);
      expect(result.exitCode).toBe(0);
    }
  );

  it.each([
    ["55P03", "adapter-pg"],
    ["57014", "adapter-pg"],
    ["55P03", "prisma-raw"],
    ["57014", "prisma-raw"],
    ["55P03", "direct"],
    ["57014", "direct"],
  ] as const)(
    "treats a busy ORPHAN schema (SQLSTATE %s, %s error shape) as kept, not errored",
    async (sqlState, shape) => {
      const schemaName = "preview_orph_busy_5150";

      mockListSchemas([schemaName]);
      mockGitHubBranches(["main"]);
      mockRegistryRow(null);
      mockObservationsBatch([
        { schema_name: schemaName, first_observed_at: hoursAgo(49) },
      ]);
      mockUpsertObservationsBatch();
      mockOrphanDropContention(sqlState, shape);
      mockCleanupStaleObservationsSuccess();

      const result = await previewSchemaCleanupService.runDailySweep(7);

      expect(mockWithMigratorClient).toHaveBeenCalledOnce();
      expect(result.counters.orphan.dropped).toBe(0);
      expect(result.counters.orphan.errored).toBe(0);
      expect(result.counters.orphan.kept).toBe(1);
      expect(result.exitCode).toBe(0);
    }
  );

  it("guards the DROP with lock_timeout and statement_timeout in one transaction", async () => {
    const schemaName = queueSchema(9103);
    const branch = queueBranch(9103);
    const statements: string[] = [];

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", branch]);
    mockRegistryRow({ last_seen_at: hoursAgo(13), branch });
    mockRevalidateRegistry({ last_seen_at: new Date(0).toISOString() });
    mockWithMigratorClient.mockImplementationOnce(
      (fn: (client: unknown) => unknown) =>
        fn({
          query: vi.fn((sql: string) => {
            statements.push(sql);
            return Promise.resolve({ rows: [] });
          }),
        })
    );
    mockCleanupStaleObservationsSuccess();

    await previewSchemaCleanupService.runDailySweep(7);

    expect(statements).toEqual([
      "BEGIN",
      expect.stringMatching(SET_LOCK_TIMEOUT_SQL),
      expect.stringMatching(SET_STATEMENT_TIMEOUT_SQL),
      expect.stringMatching(DROP_SCHEMA_SQL),
      "COMMIT",
    ]);
    expect(mockWithDbTx).not.toHaveBeenCalled();
  });
});

describe("sweep budget ceiling", () => {
  it("clamps an oversized override so the headroom cannot be erased", () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", "300000");
    try {
      expect(getSweepBudgetMs()).toBe(SWEEP_BUDGET_CEILING_MS);
    } finally {
      restore();
    }
  });

  it("still honors an override below the ceiling", () => {
    const restore = setEnv("PREVIEW_SWEEP_BUDGET_MS", "1000");
    try {
      expect(getSweepBudgetMs()).toBe(1000);
    } finally {
      restore();
    }
  });

  it("keeps the ceiling strictly under the cron route's maxDuration", () => {
    expect(SWEEP_BUDGET_CEILING_MS).toBeLessThan(cronMaxDuration * 1000);
  });
});
