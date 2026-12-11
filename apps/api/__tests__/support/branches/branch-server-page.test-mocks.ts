import { BranchListSqlRowKind } from "@/app/branches/branch-list-sql/branch-server-page-sql";

export function branchServerPageMockRows(
  queuedCandidateRows: readonly unknown[] | undefined
): BranchServerPageMockRow[] {
  const queued = (queuedCandidateRows ?? []) as CandidateSnapshotRow[];
  const ids = queued.flatMap((row) =>
    typeof row.id === "string" ? [row.id] : []
  );
  const total = Number(queued[0]?.count ?? ids.length);
  return [
    ...ids.map((id, index) =>
      scalarRow(BranchListSqlRowKind.Page, id, null, index + 1)
    ),
    scalarRow(BranchListSqlRowKind.Total, null, total, null),
    scalarRow(BranchListSqlRowKind.Retained, null, 0, null),
    scalarRow(BranchListSqlRowKind.Offset, null, 0, null),
  ];
}

function scalarRow(
  kind: BranchListSqlRowKind,
  value: string | null,
  count: number | null,
  ord: number | null
): BranchServerPageMockRow {
  return { kind, facet: null, value, label: null, count, ord };
}

type BranchServerPageMockRow = {
  kind: BranchListSqlRowKind;
  facet: string | null;
  value: string | null;
  label: string | null;
  count: number | null;
  ord: number | null;
};

type CandidateSnapshotRow = {
  id?: unknown;
  count?: unknown;
};
