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

const QUALITY_SCORE_PATTERN = /quality\s*score/i;
const SCORE_COLUMN_ID = "score";

afterEach(() => {
  cleanup();
});

describe("artifact table — Quality Score column is gone (ISS-9548)", () => {
  it("renders no Quality Score header while still rendering the other columns", () => {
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
      expect(columnId).not.toBe(SCORE_COLUMN_ID);
    }
    expect(container.textContent ?? "").not.toMatch(QUALITY_SCORE_PATTERN);
  });

  it("renders a populated row with no score cell and no quality-score vocabulary", () => {
    const item: DocumentRowItem = {
      data: makeArtifact({ title: "Quarterly rollout PRD" }),
      kind: "document",
    };

    const { container } = renderWithNav(
      <DocumentRow item={item} visibleColumns={ALL_ARTIFACT_COLUMNS} />
    );

    expect(screen.getByText("Quarterly rollout PRD")).toBeInTheDocument();

    const renderedColumnIds = Array.from(
      container.querySelectorAll("[data-column-id]")
    ).map((node) => node.getAttribute("data-column-id") ?? "");
    expect(renderedColumnIds.length).toBeGreaterThan(1);
    for (const columnId of renderedColumnIds) {
      expect(columnId).not.toBe(SCORE_COLUMN_ID);
    }

    expect(container.textContent ?? "").not.toMatch(QUALITY_SCORE_PATTERN);
  });

  it("offers no Quality Score column through the column contract itself", () => {
    expect(Object.keys(DocumentColumn)).not.toContain("Score");
    for (const [column, label] of Object.entries(ARTIFACT_COLUMN_LABELS)) {
      expect(column).not.toBe(SCORE_COLUMN_ID);
      expect(label).not.toMatch(QUALITY_SCORE_PATTERN);
    }
    for (const column of [
      ...ALL_ARTIFACT_COLUMNS,
      ...PROJECT_DEFAULT_COLUMNS,
      ...MY_TASKS_DEFAULT_COLUMNS,
    ]) {
      expect(column).not.toBe(SCORE_COLUMN_ID);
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
