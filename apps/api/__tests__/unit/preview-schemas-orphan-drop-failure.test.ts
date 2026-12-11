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

const mockLogError = vi.hoisted(() => vi.fn());

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: mockLogError },
}));

vi.mock("@repo/github", () => ({
  listAllBranchNames: mockListAllBranchNames,
}));

import { createPreviewSchemaMocks } from "@/__tests__/unit/preview-schemas-mocks";
import { previewSchemaCleanupService } from "@/app/preview-schemas/service";

const {
  mockListSchemas,
  mockRegistryRow,
  mockObservationsBatch,
  mockUpsertObservationsBatch,
  mockCleanupStaleObservationsSuccess,
  mockQueryRawOnce,
} = createPreviewSchemaMocks(
  mockWithDb,
  mockListAllBranchNames,
  mockWithMigratorClient
);

describe("previewSchemaCleanupService.runDailySweep — orphan drop generic failure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockReset();
    mockWithMigratorClient.mockReset();
    mockListAllBranchNames.mockResolvedValue(["main"]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts a non-contention drop failure as errored, not kept", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-01-15T00:00:00.000Z");
    vi.setSystemTime(now);

    const schemaName = "preview_orphan_drop_boom";
    const firstObserved = new Date(
      now.getTime() - 49 * 60 * 60 * 1000
    ).toISOString();

    mockListSchemas([schemaName]);
    mockRegistryRow(null);
    mockObservationsBatch([
      { schema_name: schemaName, first_observed_at: firstObserved },
    ]);
    mockUpsertObservationsBatch();
    mockQueryRawOnce(null);
    mockWithMigratorClient.mockImplementationOnce(() =>
      Promise.reject(new Error("connection reset"))
    );
    mockCleanupStaleObservationsSuccess();

    const result = await previewSchemaCleanupService.runDailySweep(7);

    expect(result.counters.orphan.errored).toBe(1);
    expect(result.counters.orphan.dropped).toBe(0);
    expect(result.counters.orphan.kept).toBe(0);
    expect(result.exitCode).toBe(1);
    expect(mockLogError).toHaveBeenCalledWith(
      "[preview-schema-cleanup] Failed to drop orphan schema",
      expect.objectContaining({ schemaName })
    );
  });
});
