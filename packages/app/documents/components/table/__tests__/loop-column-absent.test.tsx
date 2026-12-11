import { render as renderWithNav } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: vi.fn(() => false),
  useFeatureFlagEnabledOptional: vi.fn(() => false),
  useFeatureFlagGate: vi.fn(() => ({ isEnabled: false, isLoading: false })),
  useFeatureFlagGateOptional: vi.fn(() => ({ enabled: false, isReady: true })),
}));

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import { DocumentTableHeader } from "@repo/app/documents/components/table/table-header";
import {
  ALL_ARTIFACT_COLUMNS,
  ARTIFACT_COLUMN_LABELS,
  DocumentColumn,
  MY_TASKS_DEFAULT_COLUMNS,
  PROJECT_DEFAULT_COLUMNS,
} from "@repo/app/shared/hooks/use-column-visibility";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";

const LOOP_PATTERN = /loop/i;

afterEach(() => {
  cleanup();
});

describe("artifact table — Loops column is gone (ISS-5306)", () => {
  it("renders no Loops column header while still rendering the other columns", () => {
    const { container } = render(
      <DocumentTableHeader
        onSort={vi.fn()}
        sortBy={null}
        sortDir="desc"
        visibleColumns={ALL_ARTIFACT_COLUMNS}
      />
    );

    const renderedColumnIds = Array.from(
      container.querySelectorAll("[data-column-id]")
    ).map((node) => node.getAttribute("data-column-id") ?? "");

    expect(renderedColumnIds.length).toBeGreaterThan(1);
    expect(renderedColumnIds).toContain(DocumentColumn.Assignee);

    for (const columnId of renderedColumnIds) {
      expect(columnId).not.toMatch(LOOP_PATTERN);
    }
    expect(container.textContent ?? "").not.toMatch(LOOP_PATTERN);
  });

  it("renders a populated row with no loop cell and no loop vocabulary", () => {
    const item: DocumentRowItem = {
      data: makeArtifact({ title: "Quarterly rollout PRD" }),
      kind: "document",
    };

    const { container } = renderWithNav(
      <DocumentRow item={item} visibleColumns={ALL_ARTIFACT_COLUMNS} />
    );

    expect(screen.getByText("Quarterly rollout PRD")).toBeInTheDocument();
    expect(container.textContent ?? "").not.toMatch(LOOP_PATTERN);
  });

  it("offers no Loops column through the column contract itself", () => {
    expect(Object.keys(DocumentColumn)).not.toContain("Loop");
    for (const [column, label] of Object.entries(ARTIFACT_COLUMN_LABELS)) {
      expect(column).not.toMatch(LOOP_PATTERN);
      expect(label).not.toMatch(LOOP_PATTERN);
    }
    for (const column of [
      ...ALL_ARTIFACT_COLUMNS,
      ...PROJECT_DEFAULT_COLUMNS,
      ...MY_TASKS_DEFAULT_COLUMNS,
    ]) {
      expect(column).not.toMatch(LOOP_PATTERN);
    }
  });
});

vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  useTags: () => ({ data: [], isLoading: false, isError: false }),
  useApplyTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
