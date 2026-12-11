import { vi } from "vitest";

type MockFn = ReturnType<typeof vi.fn>;

type MockSql = {
  strings: readonly string[];
};

export type PreviewSchemaMocks = ReturnType<typeof createPreviewSchemaMocks>;

export function readSqlText(query: unknown): string {
  if (!isMockSql(query)) {
    return "";
  }
  return query.strings.join("");
}

function isMockSql(query: unknown): query is MockSql {
  if (typeof query !== "object" || query === null) {
    return false;
  }
  const candidate = query as { strings?: unknown };
  return (
    Array.isArray(candidate.strings) &&
    candidate.strings.every((part) => typeof part === "string")
  );
}

export function createPreviewSchemaMocks(
  mockWithDb: MockFn,
  mockListAllBranchNames: MockFn,
  mockWithMigratorClient: MockFn
) {
  function mockQueryRawRowsOnce<T>(rows: T[]): void {
    mockWithDb.mockImplementationOnce((fn: (db: unknown) => unknown) =>
      fn({
        $queryRaw: vi.fn().mockResolvedValue(rows),
      })
    );
  }

  function mockQueryRawOnce<T>(row: T | null): void {
    mockQueryRawRowsOnce(row ? [row] : []);
  }

  function mockExecuteRawOnce(
    result: number,
    onQuery?: (query: unknown) => void
  ): void {
    mockWithDb.mockImplementationOnce((fn: (db: unknown) => unknown) =>
      fn({
        $executeRaw: vi.fn((query: unknown) => {
          onQuery?.(query);
          return Promise.resolve(result);
        }),
      })
    );
  }

  function mockExecuteRawUnsafeOnce(result: number): void {
    mockWithDb.mockImplementationOnce((fn: (db: unknown) => unknown) =>
      fn({
        $executeRawUnsafe: vi.fn().mockResolvedValue(result),
      })
    );
  }

  function mockExecuteRawFailure(message: string): void {
    mockWithDb.mockImplementationOnce((fn: (db: unknown) => unknown) =>
      fn({
        $executeRaw: vi.fn().mockRejectedValue(new Error(message)),
      })
    );
  }

  function mockWithDbRejectsOnce(message: string): void {
    mockWithDb.mockImplementationOnce((_fn: (db: unknown) => unknown) =>
      Promise.reject(new Error(message))
    );
  }

  function mockListSchemas(names: string[]): void {
    mockQueryRawRowsOnce(names.map((nspname) => ({ nspname })));
  }

  function mockRegistryRow(
    row: { last_seen_at: string; branch?: string | null } | null
  ): void {
    mockQueryRawOnce(row);
  }

  function mockRegistryTableMissing(): void {
    mockWithDb.mockImplementationOnce((_fn: (db: unknown) => unknown) => {
      const err = new Error("relation does not exist") as Error & {
        code?: string;
      };
      err.code = "42P01";
      return Promise.reject(err);
    });
  }

  function mockSchemaExists(schemaName: string, exists: boolean): void {
    mockQueryRawRowsOnce(exists ? [{ nspname: schemaName }] : []);
  }

  function mockTransactionalDropOnce(): void {
    mockWithMigratorClient.mockImplementationOnce(
      (fn: (client: unknown) => unknown) =>
        fn({ query: vi.fn().mockResolvedValue({ rows: [] }) })
    );
  }

  function mockDropSuccess(): void {
    mockQueryRawOnce({
      last_seen_at: new Date(0).toISOString(),
      branch: null,
    });
    mockTransactionalDropOnce();
  }

  function mockOrphanDropSuccess(): void {
    mockQueryRawOnce(null);
    mockTransactionalDropOnce();
  }

  function mockDropBlockedByRevalidation(lastSeenAt: string): void {
    mockQueryRawOnce({ last_seen_at: lastSeenAt, branch: null });
  }

  function mockDropFailure(message: string): void {
    mockQueryRawOnce({
      last_seen_at: new Date(0).toISOString(),
      branch: null,
    });
    mockWithMigratorClient.mockImplementationOnce(() =>
      Promise.reject(new Error(message))
    );
  }

  function mockContendedDropOnce(
    sqlState: DropContentionSqlState,
    shape: DropContentionShape
  ): void {
    mockWithMigratorClient.mockImplementationOnce(() =>
      Promise.reject(contentionError(sqlState, shape))
    );
  }

  function mockDropContention(
    sqlState: DropContentionSqlState = "55P03",
    shape: DropContentionShape = "direct"
  ): void {
    mockQueryRawOnce({
      last_seen_at: new Date(0).toISOString(),
      branch: null,
    });
    mockContendedDropOnce(sqlState, shape);
  }

  function mockOrphanDropContention(
    sqlState: DropContentionSqlState = "55P03",
    shape: DropContentionShape = "direct"
  ): void {
    mockQueryRawOnce(null);
    mockContendedDropOnce(sqlState, shape);
  }

  function mockRevalidateRegistry(
    row: { last_seen_at: string; branch?: string | null } | null
  ): void {
    mockQueryRawOnce(row);
  }

  function mockObservationsBatch(
    rows: Array<{ schema_name: string; first_observed_at: string }>
  ): void {
    mockQueryRawRowsOnce(rows);
  }

  function mockUpsertObservationsBatch(): void {
    mockExecuteRawOnce(1);
  }

  return {
    mockDropContention,
    mockOrphanDropContention,
    mockRevalidateRegistry,
    mockOrphanDropSuccess,
    mockDropBlockedByRevalidation,
    mockTransactionalDropOnce,
    mockObservationsBatch,
    mockUpsertObservationsBatch,
    mockQueryRawOnce,
    mockQueryRawRowsOnce,
    mockExecuteRawOnce,
    mockExecuteRawUnsafeOnce,
    mockExecuteRawFailure,
    mockListSchemas,
    mockRegistryRow,
    mockRegistryTableMissing,
    mockSchemaExists,
    mockDropSuccess,
    mockDropFailure,
    mockObservationReadFailure: mockWithDbRejectsOnce,
    mockCleanupStaleObservationsFailure: mockExecuteRawFailure,

    mockObservationRow(row: { first_observed_at: string } | null): void {
      mockQueryRawOnce(row);
    },

    mockUpsertObservationSuccess(): void {
      mockExecuteRawOnce(1);
    },

    mockCleanupStaleObservationsSuccess(
      onQuery?: (query: unknown) => void
    ): void {
      mockExecuteRawOnce(0, onQuery);
    },

    mockGitHubBranches(branches: string[]): void {
      mockListAllBranchNames.mockResolvedValueOnce(branches);
    },

    mockGitHubBranchesFailure(message: string): void {
      mockListAllBranchNames.mockRejectedValueOnce(new Error(message));
    },
  };
}

type DropContentionSqlState = "55P03" | "57014";

type DropContentionShape = "adapter-pg" | "prisma-raw" | "direct";

function contentionError(
  sqlState: DropContentionSqlState,
  shape: DropContentionShape
): Error {
  const err = new Error("canceling statement due to lock timeout") as Error & {
    code?: string;
    meta?: Record<string, unknown>;
  };
  if (shape === "adapter-pg") {
    err.code = "P2010";
    err.meta = {
      driverAdapterError: { cause: { originalCode: sqlState } },
    };
  } else if (shape === "prisma-raw") {
    err.code = "P2010";
    err.meta = { code: sqlState };
  } else {
    err.code = sqlState;
  }
  return err;
}
