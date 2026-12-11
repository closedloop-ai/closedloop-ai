import { vi } from "vitest";

type BranchIdentityPair = { repositoryFullName: string; branchName: string };

type BranchDetailFindManyDouble = (args: {
  where: { organizationId: string; OR: BranchIdentityPair[] };
}) => Promise<Array<BranchIdentityPair & { artifactId: string }>>;

const EXISTING_BRANCH_ROWS_MARKER = 'AS "assigned"';
export const BRANCH_OWNER_SEED_MARKER = 'RETURNING t.id AS "artifactId"';

export function routeExistingBranchRows(
  branchDetailFindMany: BranchDetailFindManyDouble,
  otherQueries: (...args: unknown[]) => unknown
): ReturnType<typeof vi.fn> {
  return vi.fn((query: unknown, ...rest: unknown[]) => {
    const statement = query as { sql?: unknown; values?: unknown[] };
    if (
      typeof statement?.sql === "string" &&
      statement.sql.includes(BRANCH_OWNER_SEED_MARKER)
    ) {
      return Promise.resolve([]);
    }
    if (
      typeof statement?.sql !== "string" ||
      !statement.sql.includes(EXISTING_BRANCH_ROWS_MARKER)
    ) {
      return otherQueries(query, ...rest);
    }
    const [organizationId, repositoryFullNames, branchNames] =
      statement.values as [string, string[], string[]];
    return branchDetailFindMany({
      where: {
        organizationId,
        OR: repositoryFullNames.map((repositoryFullName, index) => ({
          repositoryFullName,
          branchName: branchNames[index],
        })),
      },
    }).then((rows) => rows.map((row) => ({ ...row, assigned: false })));
  });
}
