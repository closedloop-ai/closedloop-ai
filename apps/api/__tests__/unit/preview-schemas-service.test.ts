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

import { log } from "@repo/observability/log";
import { previewSchemaCleanupService } from "@/app/preview-schemas/service";
import { createPreviewSchemaMocks, readSqlText } from "./preview-schemas-mocks";

const {
  mockObservationsBatch,
  mockOrphanDropSuccess,
  mockUpsertObservationsBatch,
  mockCleanupStaleObservationsFailure,
  mockCleanupStaleObservationsSuccess,
  mockDropFailure,
  mockDropSuccess,
  mockGitHubBranches,
  mockGitHubBranchesFailure,
  mockListSchemas,
  mockObservationReadFailure,
  mockObservationRow,
  mockRegistryRow,
  mockRegistryTableMissing,
} = createPreviewSchemaMocks(
  mockWithDb,
  mockListAllBranchNames,
  mockWithMigratorClient
);

const CLEANUP_REGISTRY_EXISTS_GUARD_SQL =
  /to_regclass\('public\.preview_schemas'\)\s+IS\s+NOT\s+NULL/;
const CLEANUP_REGISTRY_DELETE_SQL =
  /FROM\s+public\.preview_schemas\s+AS\s+registry/;

describe("previewSchemaCleanupService.runDailySweep", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty summary with zero counters when no preview schemas exist", async () => {
    mockListSchemas([]);
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep();

    expect(result.exitCode).toBe(0);
    expect(result.counters["ttl-expired"].dropped).toBe(0);
    expect(result.counters.orphan.dropped).toBe(0);
    expect(mockWithDb).toHaveBeenCalledTimes(2);
  });

  it("preserves active schema (seen within TTL window) and does not drop it", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_active_abc12345";
    const lastSeenAt = new Date(
      now.getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow({ last_seen_at: lastSeenAt });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(result.counters["ttl-expired"].dropped).toBe(0);
    expect(result.counters.orphan.dropped).toBe(0);

    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("drops stale schema (last_seen_at older than TTL) and increments ttl-expired.dropped", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_stale_abc12345";
    const lastSeenAt = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow({ last_seen_at: lastSeenAt });
    mockDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["ttl-expired"].dropped).toBe(1);
    expect(result.counters["ttl-expired"].errored).toBe(0);

    expect(mockWithDb).toHaveBeenCalledTimes(4);
  });

  it("observes orphan schema on first encounter and does not drop it (grace window)", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_orphan_abc12345";

    mockListSchemas([schemaName]);
    mockRegistryRow(null);
    mockObservationsBatch([]);
    mockUpsertObservationsBatch();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters.orphan.dropped).toBe(0);
    expect(result.counters.orphan.kept).toBe(1);

    expect(mockWithDb).toHaveBeenCalledTimes(5);
  });

  it("drops orphan schema when grace window has elapsed", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_orphan_grace_elapsed";
    const firstObserved = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow(null);
    mockObservationsBatch([
      { schema_name: schemaName, first_observed_at: firstObserved },
    ]);
    mockUpsertObservationsBatch();
    mockOrphanDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters.orphan.dropped).toBe(1);
    expect(result.counters.orphan.kept).toBe(0);
  });

  it("keeps orphan schema when within grace window on re-observation", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_orphan_in_grace";
    const firstObserved = new Date(
      now.getTime() - 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow(null);
    mockObservationsBatch([
      { schema_name: schemaName, first_observed_at: firstObserved },
    ]);
    mockUpsertObservationsBatch();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters.orphan.kept).toBe(1);
    expect(result.counters.orphan.dropped).toBe(0);
  });

  it("drops orphan schema when registry table is missing (42P01) and grace has elapsed", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_orphan_notbl123";
    let cleanupSql = "";
    const firstObserved = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryTableMissing();
    mockObservationsBatch([
      { schema_name: schemaName, first_observed_at: firstObserved },
    ]);
    mockUpsertObservationsBatch();
    mockOrphanDropSuccess();
    mockCleanupStaleObservationsSuccess((query) => {
      cleanupSql = readSqlText(query);
    });

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters.orphan.dropped).toBe(1);
    expect(cleanupSql).toMatch(CLEANUP_REGISTRY_EXISTS_GUARD_SQL);
    expect(cleanupSql).toMatch(CLEANUP_REGISTRY_DELETE_SQL);
  });

  it("increments ttl-expired.errored when drop fails and returns exitCode 1", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_stale_dropfail1";
    const lastSeenAt = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow({ last_seen_at: lastSeenAt });
    mockDropFailure("DROP failed: permission denied");
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(1);
    expect(result.counters["ttl-expired"].errored).toBe(1);
    expect(result.counters["ttl-expired"].dropped).toBe(0);
  });

  it("processes mix of active, stale, and orphan schemas correctly", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const active = "preview_active_11111111";
    const stale = "preview_stale_22222222";
    const orphan = "preview_orphan_33333333";
    const firstObserved = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    const recentLastSeen = new Date(
      now.getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();
    const oldLastSeen = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([active, stale, orphan]);
    mockRegistryRow({ last_seen_at: recentLastSeen });
    mockRegistryRow({ last_seen_at: oldLastSeen });
    mockRegistryRow(null);
    mockDropSuccess();
    mockObservationsBatch([
      { schema_name: orphan, first_observed_at: firstObserved },
    ]);
    mockUpsertObservationsBatch();
    mockOrphanDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(result.counters["ttl-expired"].dropped).toBe(1);
    expect(result.counters.orphan.dropped).toBe(1);

    expect(mockWithDb).toHaveBeenCalledTimes(9);
  });

  it("runs cleanupStaleObservations at the end of sweep", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_active_cleanup1";
    const lastSeenAt = new Date(
      now.getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow({ last_seen_at: lastSeenAt });
    mockCleanupStaleObservationsSuccess();

    await previewSchemaCleanupService.runDailySweep(7);

    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("returns a structured sweep result when cleanupStaleObservations fails", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_active_cleanup_failure";
    const lastSeenAt = new Date(
      now.getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow({ last_seen_at: lastSeenAt });
    mockCleanupStaleObservationsFailure("cleanup query timed out");

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(1);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(result.counters.registryReadErrored).toBe(1);
    expect(result.summary).toContain("registry-read[errored=1]");
  });
});

describe("previewSchemaCleanupService.runDailySweep — orphan error isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts every orphan as errored and drops none when the batched observation read fails", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanA = "preview_orphan_fail1111";
    const orphanB = "preview_orphan_ok222222";

    mockListSchemas([orphanA, orphanB]);
    mockRegistryRow(null);
    mockRegistryRow(null);
    mockObservationReadFailure("connection lost during observation read");
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters.orphan.errored).toBe(2);
    expect(result.counters.orphan.dropped).toBe(0);
    expect(result.counters.orphan.kept).toBe(0);
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(1);
  });
});

describe("previewSchemaCleanupService.runDryRun", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty report with no schemas", async () => {
    mockListSchemas([]);

    const result = await previewSchemaCleanupService.runDryRun();

    expect(result.wouldDropStale).toEqual([]);
    expect(result.wouldDropOrphaned).toEqual([]);
    expect(result.wouldKeepInGrace).toEqual([]);
    expect(result.keptActive).toEqual([]);
    expect(mockWithDb).toHaveBeenCalledTimes(1);
  });

  it("classifies stale schema into wouldDropStale without issuing any DROP", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const staleSchema = "preview_stale_dryrun11";
    const oldLastSeen = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([staleSchema]);
    mockRegistryRow({ last_seen_at: oldLastSeen });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropStale).toEqual([staleSchema]);
    expect(result.wouldDropOrphaned).toEqual([]);
    expect(result.wouldKeepInGrace).toEqual([]);
    expect(result.keptActive).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(2);
  });

  it("classifies orphan with elapsed grace into wouldDropOrphaned", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanSchema = "preview_orphan_dryrun22";
    const firstObserved = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([orphanSchema]);
    mockRegistryRow(null);
    mockObservationRow({ first_observed_at: firstObserved });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphaned).toEqual([orphanSchema]);
    expect(result.wouldKeepInGrace).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("classifies orphan within grace into wouldKeepInGrace", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanSchema = "preview_orphan_grace_dr";
    const firstObserved = new Date(
      now.getTime() - 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([orphanSchema]);
    mockRegistryRow(null);
    mockObservationRow({ first_observed_at: firstObserved });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldKeepInGrace).toEqual([orphanSchema]);
    expect(result.wouldDropOrphaned).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("classifies never-observed orphan into wouldKeepInGrace", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanSchema = "preview_orphan_new_dry1";

    mockListSchemas([orphanSchema]);
    mockRegistryRow(null);
    mockObservationRow(null);

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldKeepInGrace).toEqual([orphanSchema]);
    expect(result.wouldDropOrphaned).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("classifies active schema into keptActive without issuing any DROP", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const activeSchema = "preview_active_dryrun33";
    const recentLastSeen = new Date(
      now.getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([activeSchema]);
    mockRegistryRow({ last_seen_at: recentLastSeen });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.keptActive).toEqual([activeSchema]);
    expect(result.wouldDropStale).toEqual([]);
    expect(result.wouldDropOrphaned).toEqual([]);
    expect(result.wouldKeepInGrace).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(2);
  });

  it("performs zero DB mutations across a mix of schema categories", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const active = "preview_active_mix11111";
    const stale = "preview_stale_mix222222";
    const orphanNew = "preview_orphan_mix33333";
    const orphanOld = "preview_orphan_mix44444";

    const recentLastSeen = new Date(
      now.getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();
    const oldLastSeen = new Date(
      now.getTime() - 14 * 24 * 60 * 60 * 1000
    ).toISOString();
    const firstObservedOld = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([active, stale, orphanNew, orphanOld]);
    mockRegistryRow({ last_seen_at: recentLastSeen });
    mockRegistryRow({ last_seen_at: oldLastSeen });
    mockRegistryRow(null);
    mockRegistryRow(null);
    mockObservationRow(null);
    mockObservationRow({ first_observed_at: firstObservedOld });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.keptActive).toEqual([active]);
    expect(result.wouldDropStale).toEqual([stale]);
    expect(result.wouldKeepInGrace).toEqual([orphanNew]);
    expect(result.wouldDropOrphaned).toEqual([orphanOld]);

    expect(mockWithDb).toHaveBeenCalledTimes(7);
  });

  it("includes wouldKeepInGrace count in dry-run summary", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanSchema = "preview_orphan_summ1111";

    mockListSchemas([orphanSchema]);
    mockRegistryRow(null);
    mockObservationRow(null);

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.summary).toContain("would-keep-in-grace=1");
    expect(result.summary).toContain("would-drop=0");
  });

  it("keeps dry-run going when an orphan observation read fails", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const failingOrphan = "preview_orphan_dry_fail";
    const oldOrphan = "preview_orphan_dry_old";
    const firstObserved = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([failingOrphan, oldOrphan]);
    mockRegistryRow(null);
    mockRegistryRow(null);
    mockObservationReadFailure("observation table unavailable");
    mockObservationRow({ first_observed_at: firstObserved });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldKeepInGrace).toEqual([failingOrphan]);
    expect(result.wouldDropOrphaned).toEqual([oldOrphan]);
    expect(result.counters.orphan.errored).toBe(1);
    expect(result.summary).toContain("observation-read[errored=1]");
  });

  it("returns wouldDropOrphanBranch with schemas whose branch no longer exists on GitHub", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanBranchSchema = "preview_dead_dryrun4444";
    const activeSchema = "preview_live_dryrun5555";
    const recentLastSeen = new Date(
      now.getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([orphanBranchSchema, activeSchema]);
    mockGitHubBranches(["main", "feat/still-open"]);
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/deleted",
    });
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/still-open",
    });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphanBranch).toEqual([orphanBranchSchema]);
    expect(result.keptActive).toEqual([activeSchema]);
    expect(result.wouldDropStale).toEqual([]);
    expect(result.wouldDropOrphaned).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(3);
    expect(mockListAllBranchNames).toHaveBeenCalledTimes(1);
  });

  it("returns empty wouldDropOrphanBranch when GitHub API fails (graceful degradation)", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_branchfail_dry5";
    const recentLastSeen = new Date(
      now.getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockGitHubBranchesFailure("GitHub API 503");
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/some-branch",
    });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphanBranch).toEqual([]);
    expect(result.keptActive).toEqual([schemaName]);
    expect(result.wouldDropStale).toEqual([]);
    expect(result.wouldDropOrphaned).toEqual([]);

    expect(mockWithDb).toHaveBeenCalledTimes(2);
    expect(mockListAllBranchNames).toHaveBeenCalledTimes(1);
  });

  it("buildDryRunSummary includes orphan-branch count in the summary string", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const orphanBranchSchema = "preview_dead_summary111";
    const recentLastSeen = new Date(
      now.getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([orphanBranchSchema]);
    mockGitHubBranches(["main"]);
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/gone",
    });

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphanBranch).toEqual([orphanBranchSchema]);
    expect(result.summary).toContain("orphan-branch=1");
    expect(result.summary).toContain("would-drop=1");
  });
});

describe("previewSchemaCleanupService — branch-aware sweep (partitionDecisionsWithBranch / fetchLiveBranches)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    mockListAllBranchNames.mockResolvedValue(["main"]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-15T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("schema with a branch that no longer exists on GitHub is categorized as orphan-branch and dropped", async () => {
    const schemaName = "preview_stale_b1111111";
    const recentLastSeen = new Date(
      new Date("2026-01-15T00:00:00.000Z").getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", "develop"]);
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "deleted-branch",
    });
    mockDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["orphan-branch"].dropped).toBe(1);
    expect(result.counters["ttl-expired"].kept).toBe(0);
    expect(mockWithDb).toHaveBeenCalledTimes(4);
    expect(mockListAllBranchNames).toHaveBeenCalledTimes(1);
  });

  it("schema with a branch that still exists on GitHub remains active", async () => {
    const schemaName = "preview_active_b2222222";
    const recentLastSeen = new Date(
      new Date("2026-01-15T00:00:00.000Z").getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main", "feat/still-open"]);
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/still-open",
    });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(mockWithDb).toHaveBeenCalledTimes(3);
    expect(mockListAllBranchNames).toHaveBeenCalledTimes(1);
  });

  it("schema with NULL branch is skipped by the branch-aware pass and left for TTL handling", async () => {
    const schemaName = "preview_nobranch_333333";
    const recentLastSeen = new Date(
      new Date("2026-01-15T00:00:00.000Z").getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockGitHubBranches(["main"]);
    mockRegistryRow({ last_seen_at: recentLastSeen, branch: null });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("GitHub API failure causes fetchLiveBranches to return null and the branch-aware pass is skipped entirely", async () => {
    const schemaName = "preview_branchfail_4444";
    const recentLastSeen = new Date(
      new Date("2026-01-15T00:00:00.000Z").getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockGitHubBranchesFailure("GitHub API 503");
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "some-branch",
    });
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(1);
    expect(mockListAllBranchNames).toHaveBeenCalledTimes(1);
    expect(mockWithDb).toHaveBeenCalledTimes(3);
  });

  it("runDailySweep integration: branch-aware pass correctly separates live, deleted-branch, and null-branch schemas", async () => {
    const now = new Date("2026-01-15T00:00:00.000Z");
    const recentLastSeen = new Date(
      now.getTime() - 2 * 24 * 60 * 60 * 1000
    ).toISOString();
    const oldLastSeen = new Date(
      now.getTime() - 10 * 24 * 60 * 60 * 1000
    ).toISOString();

    const liveBranchSchema = "preview_live_b5555555";
    const deadBranchSchema = "preview_dead_b6666666";
    const nullBranchSchema = "preview_null_b7777777";
    const staleSchema = "preview_stale_b8888888";

    mockListSchemas([
      liveBranchSchema,
      deadBranchSchema,
      nullBranchSchema,
      staleSchema,
    ]);
    mockGitHubBranches(["main", "feat/live-branch"]);

    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/live-branch",
    });
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: "feat/deleted-branch",
    });
    mockRegistryRow({
      last_seen_at: recentLastSeen,
      branch: null,
    });
    mockRegistryRow({
      last_seen_at: oldLastSeen,
      branch: "feat/old",
    });

    mockDropSuccess();
    mockDropSuccess();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(2);
    expect(result.counters["ttl-expired"].dropped).toBe(1);
    expect(result.counters["orphan-branch"].dropped).toBe(1);
    expect(result.counters.orphan.dropped).toBe(0);

    expect(mockWithDb).toHaveBeenCalledTimes(8);
    expect(mockListAllBranchNames).toHaveBeenCalledTimes(1);
  });

  it("skips the branch-aware pass when orphan candidates exceed the mass-drop cap", async () => {
    const now = new Date("2026-01-15T00:00:00.000Z");
    const recentLastSeen = new Date(
      now.getTime() - 1 * 24 * 60 * 60 * 1000
    ).toISOString();
    const schemaNames = Array.from(
      { length: 12 },
      (_unused, index) =>
        `preview_mass_cap_${index.toString().padStart(2, "0")}`
    );

    mockListSchemas(schemaNames);
    mockGitHubBranches([
      "main",
      "feat/live-0",
      "feat/live-1",
      "feat/live-2",
      "feat/live-3",
      "feat/live-4",
    ]);

    for (let index = 0; index < schemaNames.length; index += 1) {
      mockRegistryRow({
        last_seen_at: recentLastSeen,
        branch:
          index < 5 ? `feat/live-${index}` : `refs/heads/feat/live-${index}`,
      });
    }
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.exitCode).toBe(0);
    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.counters["orphan-branch"].kept).toBe(7);
    expect(result.counters["ttl-expired"].kept).toBe(5);
    expect(mockWithDb).toHaveBeenCalledTimes(14);
    expect(log.warn).toHaveBeenCalledWith(
      "[preview-schema-cleanup] Skipping branch-aware pass: orphan-branch candidates exceed mass-drop cap",
      expect.objectContaining({
        branchAwareCandidateCount: 12,
        orphanBranchCandidateCount: 7,
      })
    );
  });
});
