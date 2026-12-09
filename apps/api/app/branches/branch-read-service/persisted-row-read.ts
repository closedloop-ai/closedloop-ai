import type { BranchCommit } from "@repo/api/src/types/branch";
import { ArtifactType, type Prisma, type PrismaClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { isOrgScopeOwned, resolveOrgScope } from "@/lib/org-scope";
import type { CanonicalCloudBranchActivityAtom } from "../branch-activity-canonical-read";
import {
  type BranchAnalyticsArtifactRow,
  branchAnalyticsSelect,
  hasBranchAnalyticsRow,
} from "../branch-analytics-select";
import { BranchCandidateActivity } from "../branch-candidate-activity-sql";
import {
  applyBranchCandidateActivitySnapshot,
  type BranchCandidateSnapshot,
  getBranchCandidateSnapshots,
  indexBranchCandidateSnapshots,
} from "../branch-candidate-read";
import {
  branchArtifactSelectForOrganization,
  branchDetailArtifactSelectForOrganization,
  type SelectedBranchDetailArtifact,
} from "../branch-read-selects";
import {
  type BranchFileChangeTotals,
  EMPTY_BRANCH_FILE_CHANGE_TOTALS,
  getBranchFileChangeTotals,
} from "./file-change-totals-read";
import { toIso } from "./session-usage-window";

type SelectedBranchListArtifact = Prisma.ArtifactGetPayload<{
  select: ReturnType<typeof branchArtifactSelectForOrganization>;
}>;

type BranchArtifactRowWithBranch = SelectedBranchListArtifact & {
  branch: NonNullable<SelectedBranchListArtifact["branch"]>;
};

export type BranchArtifactRow = BranchArtifactRowWithBranch & {
  branch: BranchArtifactRowWithBranch["branch"] & {
    activityAtoms: CanonicalCloudBranchActivityAtom[];
  };
};

type BranchDetailArtifactRowWithBranch = SelectedBranchDetailArtifact & {
  branch: NonNullable<SelectedBranchDetailArtifact["branch"]>;
};

export type BranchDetailArtifactRow = BranchDetailArtifactRowWithBranch & {
  branch: BranchDetailArtifactRowWithBranch["branch"] & {
    activityAtoms: CanonicalCloudBranchActivityAtom[];
    fileChangeTotals: BranchFileChangeTotals;
  };
};

type PersistedBranchReadClient = Pick<
  PrismaClient,
  "$queryRaw" | "artifact" | "branchFileChange"
>;

export async function getBranchRowsById(
  db: PersistedBranchReadClient,
  organizationId: string,
  branchIds: string[],
  evaluationNow: Date
): Promise<BranchArtifactRow[]> {
  if (branchIds.length === 0) {
    return [];
  }
  const [rows, activity] = await Promise.all([
    hydrateArtifactChunks(branchIds, (ids) =>
      db.artifact.findMany({
        where: branchRowsWhere(organizationId, ids),
        select: branchArtifactSelectForOrganization(organizationId),
      })
    ),
    getBranchCandidateSnapshots(
      db,
      organizationId,
      { limit: 1, offset: 0, evaluationNow },
      BranchCandidateActivity.Live,
      branchIds
    ),
  ]);
  const activityById = indexBranchCandidateSnapshots(activity);
  return selectRowsInIdOrder(
    rows
      .filter(hasBranchArtifactRow)
      .map((row) => applyBranchCandidateActivitySnapshot(row, activityById)),
    branchIds
  );
}

export async function getBranchAnalyticsRows(
  db: PersistedBranchReadClient,
  organizationId: string,
  branchIds: string[],
  candidates: readonly BranchCandidateSnapshot[]
): Promise<BranchAnalyticsArtifactRow[]> {
  if (branchIds.length === 0) {
    return [];
  }
  const [hydrated, totalsByBranch] = await Promise.all([
    hydrateArtifactChunks(branchIds, (ids) =>
      db.artifact.findMany({
        where: branchRowsWhere(organizationId, ids),
        select: branchAnalyticsSelect,
      })
    ),
    getBranchFileChangeTotals(db, organizationId, branchIds),
  ]);
  const rows = hydrated.filter(hasBranchAnalyticsRow);
  const candidatesById = indexBranchCandidateSnapshots(candidates);
  return selectRowsInIdOrder(
    rows
      .map((row) => applyBranchCandidateActivitySnapshot(row, candidatesById))
      .map((row) => applyBranchFileChangeTotals(row, totalsByBranch)),
    branchIds
  );
}

export async function findBranchArtifact(
  db: PersistedBranchReadClient,
  organizationId: string,
  branchId: string
): Promise<BranchDetailArtifactRow | null> {
  const query = { limit: 1, offset: 0, evaluationNow: new Date() };
  const [candidate] = await getBranchCandidateSnapshots(
    db,
    organizationId,
    query,
    BranchCandidateActivity.Live,
    [branchId]
  );
  if (!candidate) {
    return null;
  }
  const row = await db.artifact.findFirst({
    where: branchWhere(organizationId, branchId),
    select: branchDetailArtifactSelectForOrganization(organizationId),
  });
  if (!hasBranchDetailArtifactRow(row)) {
    return null;
  }
  const scoped = resolveOrgScope(organizationId, row);
  if (!isOrgScopeOwned(scoped)) {
    return null;
  }
  const [confirmedCandidate] = await getBranchCandidateSnapshots(
    db,
    organizationId,
    query,
    BranchCandidateActivity.Live,
    [branchId]
  );
  if (!confirmedCandidate) {
    return null;
  }
  return applyBranchFileChangeTotals(
    applyBranchCandidateActivitySnapshot(
      scoped.value,
      new Map([[confirmedCandidate.id, confirmedCandidate]])
    ),
    await getBranchFileChangeTotals(db, organizationId, [branchId])
  );
}

export function selectRowsInIdOrder<Row extends { id: string }>(
  rows: readonly Row[],
  ids: readonly string[]
): Row[] {
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  return ids.flatMap((id) => {
    const row = rowsById.get(id);
    return row ? [row] : [];
  });
}

function branchWhere(
  organizationId: string,
  branchId: string
): Prisma.ArtifactWhereInput {
  return {
    id: branchId,
    organizationId,
    type: ArtifactType.BRANCH,
    branch: { isNot: null },
  };
}

function hasBranchArtifactRow(
  row: SelectedBranchListArtifact | null
): row is BranchArtifactRowWithBranch {
  return Boolean(row?.branch);
}

function hasBranchDetailArtifactRow(
  row: SelectedBranchDetailArtifact | null
): row is BranchDetailArtifactRowWithBranch {
  return Boolean(row?.branch);
}

export const BRANCH_ROW_HYDRATION_BATCH_SIZE = 2000;

function branchRowsWhere(
  organizationId: string,
  ids: readonly string[]
): Prisma.ArtifactWhereInput {
  return {
    id: { in: [...ids] },
    organizationId,
    type: ArtifactType.BRANCH,
    branch: { isNot: null },
  };
}

async function hydrateArtifactChunks<Row>(
  branchIds: readonly string[],
  read: (ids: readonly string[]) => Promise<Row[]>
): Promise<Row[]> {
  const chunks = await Promise.all(
    chunksOf(branchIds, BRANCH_ROW_HYDRATION_BATCH_SIZE).map(read)
  );
  return chunks.flat();
}

export async function getBranchCommits(
  db: Pick<PrismaClient, "commitDetail">,
  branchArtifactId: string
): Promise<BranchCommit[]> {
  const rows = await db.commitDetail.findMany({
    where: { branchArtifactId },
    orderBy: { committedAt: "asc" },
    select: { sha: true, committedAt: true, message: true },
  });
  return rows
    .filter(
      (row): row is typeof row & { committedAt: Date } =>
        row.committedAt !== null
    )
    .sort((a, b) => a.committedAt.getTime() - b.committedAt.getTime())
    .map((row) => ({
      sha: row.sha,
      committedAt: toIso(row.committedAt),
      message: row.message ?? "",
    }));
}

function applyBranchFileChangeTotals<
  Row extends { id: string; branch: object },
>(
  row: Row,
  totalsByBranch: ReadonlyMap<string, BranchFileChangeTotals>
): Row & {
  branch: Row["branch"] & { fileChangeTotals: BranchFileChangeTotals };
} {
  return {
    ...row,
    branch: {
      ...row.branch,
      fileChangeTotals:
        totalsByBranch.get(row.id) ?? EMPTY_BRANCH_FILE_CHANGE_TOTALS,
    },
  };
}
