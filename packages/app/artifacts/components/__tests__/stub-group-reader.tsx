import type { DocumentWithProject } from "@repo/api/src/types/document";
import type { PagedListGroupReaderProps } from "@repo/app/shared/lib/paged-list-source";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { useEffect, useState } from "react";
import { vi } from "vitest";

export const stubReaderCellIds: string[][] = [];

export function StubGroupReader({
  cells,
  enabledCellIds,
  onCellChange,
  request,
}: PagedListGroupReaderProps<DocumentWithProject, { filter: string }>) {
  stubReaderCellIds.push(cells.map((cell) => cell.id));
  return cells
    .filter((cell) => enabledCellIds.has(cell.id))
    .map((cell) => (
      <StubGroupCell
        filter={request.filter}
        id={cell.id}
        key={cell.id}
        onCellChange={onCellChange}
      />
    ));
}

function StubGroupCell({
  filter,
  id,
  onCellChange,
}: {
  filter: string;
  id: string;
  onCellChange: PagedListGroupReaderProps<
    DocumentWithProject,
    { filter: string }
  >["onCellChange"];
}) {
  const [page, setPage] = useState(1);
  useEffect(() => {
    const first = createMockDocument({
      id: filter === "first" ? "doc-first" : "doc-replacement",
      title:
        filter === "first" ? "First grouped row" : "Replacement grouped row",
      latestVersion: filter === "first" ? 17 : 19,
    });
    const next = createMockDocument({
      id: "doc-next",
      title: "Next grouped row",
      latestVersion: 18,
    });
    onCellChange(id, {
      items: filter === "first" && page === 2 ? [first, next] : [first],
      pageCount: page,
      hasNextPage: filter === "first" && page === 1,
      isFetching: false,
      isFetchingNextPage: false,
      isLoading: false,
      isError: false,
      fetchNextPage: () => setPage(2),
      refetch: vi.fn(),
    });
  }, [filter, id, onCellChange, page]);
  return null;
}
