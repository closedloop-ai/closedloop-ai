import type { Mock } from "vitest";
import type { BranchFileChangeTotals } from "@/app/branches/branch-read-service/file-change-totals-read";

export type SeededFileChange = {
  additions: number | null;
  deletions: number | null;
};

const seededFileChanges = new WeakMap<object, readonly SeededFileChange[]>();

export const EMPTY_BRANCH_FILE_CHANGE_TOTALS_FIXTURE: BranchFileChangeTotals = {
  additions: null,
  deletions: null,
  fileCount: 0,
  headSha: null,
};

export function seedRowFileChanges(
  row: object,
  changes: readonly SeededFileChange[]
): void {
  seededFileChanges.set(row, changes);
}

export function toBranchFileChangeTotals(
  changes: readonly SeededFileChange[],
  headSha: string | null = null
): BranchFileChangeTotals {
  if (changes.length === 0) {
    return { additions: null, deletions: null, fileCount: 0, headSha: null };
  }
  return {
    additions: sumOrNullWhenPartial(changes.map((change) => change.additions)),
    deletions: sumOrNullWhenPartial(changes.map((change) => change.deletions)),
    fileCount: changes.length,
    headSha,
  };
}

function sumOrNullWhenPartial(
  values: readonly (number | null)[]
): number | null {
  let total = 0;
  for (const value of values) {
    if (value == null) {
      return null;
    }
    total += value;
  }
  return total;
}

export async function seededFileChangeGroups(
  artifactMocks: { findMany: Mock; findFirst: Mock },
  args: unknown
) {
  const requested = new Set(requestedBranchIds(args));
  const rows = await seededBranchRows(artifactMocks);
  return [...rows.values()].flatMap((row) => {
    const changes = seededFileChanges.get(row) ?? [];
    return requested.has(row.id) && changes.length > 0
      ? [fileChangeGroupFor(row, changes)]
      : [];
  });
}

function requestedBranchIds(args: unknown): string[] {
  const ids = (
    args as { where?: { branchArtifactId?: { in?: unknown } } } | undefined
  )?.where?.branchArtifactId?.in;
  return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
}

type SeededBranchRow = {
  id: string;
  branch: { fileCacheHeadSha?: string | null };
};

async function seededBranchRows(artifactMocks: {
  findMany: Mock;
  findFirst: Mock;
}): Promise<Map<string, SeededBranchRow>> {
  const rows = new Map<string, SeededBranchRow>();
  for (const mock of [artifactMocks.findMany, artifactMocks.findFirst]) {
    for (const result of mock.mock.results) {
      if (result.type !== "return") {
        continue;
      }
      const resolved = await Promise.resolve(result.value).catch(() => null);
      for (const row of Array.isArray(resolved) ? resolved : [resolved]) {
        if (isSeededBranchRow(row)) {
          rows.set(row.id, row);
        }
      }
    }
  }
  return rows;
}

function isSeededBranchRow(row: unknown): row is SeededBranchRow {
  const candidate = row as SeededBranchRow | null;
  return Boolean(candidate?.id && candidate.branch);
}

function fileChangeGroupFor(
  row: SeededBranchRow,
  changes: readonly SeededFileChange[]
) {
  const additions = changes.map((change) => change.additions);
  const deletions = changes.map((change) => change.deletions);
  return {
    branchArtifactId: row.id,
    headSha: row.branch.fileCacheHeadSha ?? null,
    _sum: {
      additions: postgresSum(additions),
      deletions: postgresSum(deletions),
    },
    _count: {
      _all: changes.length,
      additions: additions.filter((value) => value !== null).length,
      deletions: deletions.filter((value) => value !== null).length,
    },
  };
}

function postgresSum(values: readonly (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0
    ? null
    : present.reduce((total, value) => total + value, 0);
}
