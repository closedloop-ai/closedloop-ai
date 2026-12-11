import { vi } from "vitest";

export function mockPrismaSql(
  strings: TemplateStringsArray | readonly string[],
  ...values: unknown[]
): MockSqlNode {
  return { strings: [...strings], values };
}

export function mockPrismaJoin(
  fragments: readonly unknown[],
  separator = ","
): MockSqlNode {
  return { values: [...fragments], separator };
}

export type MockSqlNode = {
  strings?: string[];
  values: unknown[];
  separator?: string;
};

export type MockDb = {
  gitHubInstallation: { findUnique: ReturnType<typeof vi.fn> };
  gitHubUserConnection: { findMany: ReturnType<typeof vi.fn> };
  gitHubAccessCapability: { findMany: ReturnType<typeof vi.fn> };
  gitHubInstallationRepository: { findMany: ReturnType<typeof vi.fn> };
  gitHubObservedRepository: { findMany: ReturnType<typeof vi.fn> };
  pullRequestDetail: {
    findMany: ReturnType<typeof vi.fn>;
    groupBy: ReturnType<typeof vi.fn>;
  };
  gitHubRepoSyncState: { upsert: ReturnType<typeof vi.fn> };
  organization: {
    findMany: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  $executeRaw: ReturnType<typeof vi.fn>;
};

export function makeDb(): MockDb {
  return {
    gitHubInstallation: { findUnique: vi.fn().mockResolvedValue(null) },
    gitHubUserConnection: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubAccessCapability: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubInstallationRepository: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubObservedRepository: { findMany: vi.fn().mockResolvedValue([]) },
    pullRequestDetail: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    gitHubRepoSyncState: { upsert: vi.fn().mockResolvedValue({}) },
    organization: {
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    $executeRaw: vi.fn().mockResolvedValue(0),
  };
}

export const BINDS_PER_UPSERT_ROW = 6;
export const REPO_FULL_NAME_BIND_OFFSET = 2;
export const TIER_BIND_OFFSET = 3;
export const LAST_TIER_EVALUATED_AT_BIND_OFFSET = 4;
export const UPDATED_AT_BIND_OFFSET = 5;

export function bindsOf(statement: unknown): unknown[] {
  if (!isMockSqlNode(statement)) {
    return [statement];
  }
  return statement.values.flatMap((value) => bindsOf(value));
}

export function staticSqlOf(statement: unknown): string {
  return isMockSqlNode(statement) ? (statement.strings ?? []).join(" ") : "";
}

function isMockSqlNode(value: unknown): value is MockSqlNode {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as { values?: unknown }).values)
  );
}

export function tiersByRepoFrom(db: MockDb): Map<unknown, unknown> {
  const tiers = new Map<unknown, unknown>();
  for (const call of db.$executeRaw.mock.calls) {
    const binds = bindsOf(call[0]);
    for (let row = 0; row < binds.length; row += BINDS_PER_UPSERT_ROW) {
      tiers.set(
        binds[row + REPO_FULL_NAME_BIND_OFFSET],
        binds[row + TIER_BIND_OFFSET]
      );
    }
  }
  return tiers;
}

export function failChunkCarrying(
  db: MockDb,
  repositoryFullName: string
): void {
  db.$executeRaw.mockImplementation((statement: unknown) =>
    bindsOf(statement).includes(repositoryFullName)
      ? Promise.reject(new Error("pool acquire timeout"))
      : Promise.resolve(0)
  );
}

export function failOneRepoThroughFallback(
  db: MockDb,
  repositoryFullName: string
): void {
  db.$executeRaw.mockRejectedValue(new Error("statement timeout"));
  db.gitHubRepoSyncState.upsert.mockImplementation(
    (args: {
      where: {
        organizationId_repositoryFullName: { repositoryFullName: string };
      };
    }) =>
      args.where.organizationId_repositoryFullName.repositoryFullName ===
      repositoryFullName
        ? Promise.reject(new Error("pool acquire timeout"))
        : Promise.resolve({})
  );
}

export function failEveryWrite(db: MockDb, message: string): void {
  db.$executeRaw.mockRejectedValue(new Error(message));
  db.gitHubRepoSyncState.upsert.mockRejectedValue(new Error(message));
}

export function repoRows(count: number): { repositoryFullName: string }[] {
  return Array.from({ length: count }, (_unused, index) => ({
    repositoryFullName: `acme/repo-${index}`,
  }));
}
