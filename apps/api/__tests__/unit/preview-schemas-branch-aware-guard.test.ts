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
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@repo/github", () => ({
  listAllBranchNames: mockListAllBranchNames,
}));

import { previewSchemaCleanupService } from "@/app/preview-schemas/service";
import { createPreviewSchemaMocks } from "./preview-schemas-mocks";

const {
  mockCleanupStaleObservationsSuccess,
  mockGitHubBranches,
  mockListSchemas,
  mockRegistryRow,
} = createPreviewSchemaMocks(
  mockWithDb,
  mockListAllBranchNames,
  mockWithMigratorClient
);

const NOW = new Date("2026-01-15T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

const BRANCH_SCHEMAS = [
  { schema: "preview_feat_alpha_11111111", branch: "feat/alpha" },
  { schema: "preview_feat_bravo_22222222", branch: "feat/bravo" },
  { schema: "preview_feat_delta_33333333", branch: "feat/delta" },
];

describe("branch-aware pass with an empty GitHub branch listing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("drops nothing when GitHub resolves zero branches", async () => {
    armActiveBranchSchemas();
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters["orphan-branch"].dropped).toBe(0);
    expect(result.counters["orphan-branch"].errored).toBe(0);
    expect(result.counters["ttl-expired"].kept).toBe(BRANCH_SCHEMAS.length);
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(0);
  });

  it("reports every schema as kept-active in a dry run", async () => {
    armActiveBranchSchemas();

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphanBranch).toEqual([]);
    expect(result.keptActive).toEqual(BRANCH_SCHEMAS.map((s) => s.schema));
    expect(result.withheldByMassDropCap).toEqual([]);
    expect(mockWithMigratorClient).not.toHaveBeenCalled();
  });

  it("still drops branch-carrying schemas when GitHub returns a real listing", async () => {
    armActiveBranchSchemas(["main"]);

    const result = await previewSchemaCleanupService.runDryRun(7);

    expect(result.wouldDropOrphanBranch).toEqual(
      BRANCH_SCHEMAS.map((s) => s.schema)
    );
    expect(result.keptActive).toEqual([]);
  });
});

function armActiveBranchSchemas(branches: string[] = []): void {
  const recentLastSeen = new Date(NOW.getTime() - DAY_MS).toISOString();

  mockListSchemas(BRANCH_SCHEMAS.map((s) => s.schema));
  mockGitHubBranches(branches);
  for (const { branch } of BRANCH_SCHEMAS) {
    mockRegistryRow({ last_seen_at: recentLastSeen, branch });
  }
}
