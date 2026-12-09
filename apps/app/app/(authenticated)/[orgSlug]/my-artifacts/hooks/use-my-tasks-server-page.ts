"use client";

import type { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { toRowItem } from "@repo/app/documents/components/table/document-tree";
import { useTableViewOrdering } from "@repo/app/documents/hooks/use-table-view-ordering";
import type { UseTableViewPaginationResult } from "@repo/app/documents/hooks/use-table-view-pagination";
import type { DocumentRowData } from "@repo/app/documents/lib/artifact-row-adapter";
import { GroupByMode, groupByMode } from "@repo/app/documents/lib/group-by";
import { useEffect, useMemo, useRef } from "react";

export type ServerPageSection = {
  ids: readonly string[];
  total: number;
  continued: boolean;
};

type MyTasksServerPageInput = {
  treeData: ProjectTreeResponse | null;
  documents: DocumentRowData[];
  sections: ServerPageSection[] | null;
  unitsOnPage: number;
  total: number | null;
  totalPages: number | null;
  rowsBefore: number | null;
  rowOffset: number | null;
  pageSize: number | null;
  ordering: ArtifactSectionOrdering | null;
  groupBy: GroupByMode;
  page: number;
  setPage: (page: number) => void;
};

export function useMyTasksServerPage(
  input: MyTasksServerPageInput
): UseTableViewPaginationResult {
  const { groupBy, page, setPage, sections, treeData } = input;
  const ordering = useTableViewOrdering(input.ordering ?? undefined);

  const knownTotalPages = resolveTotalPages(input);
  const totalPages = Math.max(1, knownTotalPages ?? 1);
  const clamped =
    knownTotalPages === null
      ? Math.max(0, page)
      : Math.max(0, Math.min(page, totalPages - 1));
  useEffect(() => {
    if (page !== clamped) {
      setPage(clamped);
    }
  }, [page, clamped, setPage]);

  const previousGroupBy = useRef(groupBy);
  if (previousGroupBy.current !== groupBy) {
    previousGroupBy.current = groupBy;
    if (page !== 0) {
      setPage(0);
    }
  }

  const sectionKeys = useMemo(
    () => resolveSectionKeys(sections, input.documents, groupBy, ordering),
    [sections, input.documents, groupBy, ordering]
  );

  const total = input.total ?? 0;
  const rowsBefore = input.rowsBefore ?? input.rowOffset ?? 0;

  return {
    continuedSectionKeys: sectionKeys?.continued,
    from: total === 0 ? 0 : rowsBefore + 1,
    page: clamped,
    pagedDocuments: input.documents,
    pagedTreeData: treeData,
    sectionTotalsByKey: sectionKeys?.totals,
    setPage,
    to: rowsBefore + input.unitsOnPage,
    total,
    totalPages,
  };
}

function resolveTotalPages(input: MyTasksServerPageInput): number | null {
  if (input.totalPages !== null) {
    return input.totalPages;
  }
  if (input.total === null || input.pageSize === null) {
    return null;
  }
  return Math.max(1, Math.ceil(input.total / input.pageSize));
}

function resolveSectionKeys(
  sections: ServerPageSection[] | null,
  documents: DocumentRowData[],
  groupBy: GroupByMode,
  ordering: ReturnType<typeof useTableViewOrdering>
): { totals: Map<string, number>; continued: Set<string> } | undefined {
  if (sections === null || groupBy === GroupByMode.None) {
    return undefined;
  }
  const rowsById = new Map(documents.map((row) => [row.id, row]));
  const totals = new Map<string, number>();
  const continued = new Set<string>();
  for (const section of sections) {
    const key = sectionKeyOf(section, rowsById, groupBy, ordering);
    if (key === null) {
      continue;
    }
    totals.set(key, (totals.get(key) ?? 0) + section.total);
    if (section.continued) {
      continued.add(key);
    }
  }
  return { continued, totals };
}

function sectionKeyOf(
  section: ServerPageSection,
  rowsById: ReadonlyMap<string, DocumentRowData>,
  groupBy: GroupByMode,
  ordering: ReturnType<typeof useTableViewOrdering>
): string | null {
  for (const id of section.ids) {
    const row = rowsById.get(id);
    if (row === undefined) {
      continue;
    }
    const grouped = groupByMode(
      [row],
      toRowItem,
      groupBy as Exclude<GroupByMode, typeof GroupByMode.None>,
      ordering.groupOptions
    );
    return grouped[0]?.descriptor.key ?? null;
  }
  return null;
}
