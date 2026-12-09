import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockWidth = vi.fn<() => number>(() => 1024);

vi.mock("@repo/design-system/hooks/use-container-width", () => ({
  useContainerWidth: () => ({ ref: { current: null }, width: mockWidth() }),
}));

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import {
  DocumentRow,
  getDocumentRowGridTemplateColumns,
} from "@repo/app/documents/components/table/document-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DocumentColumn as Col } from "@repo/app/shared/hooks/use-column-visibility";

import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";

const ITEM: DocumentRowItem = {
  kind: "document",
  data: makeArtifact({ id: "artifact-1", title: "Responsive rollout PRD" }),
};

const VISIBLE_COLUMNS = [Col.Type, Col.Assignee, Col.Updated];

afterEach(() => {
  cleanup();
  mockWidth.mockReturnValue(1024);
});

describe("DocumentRow narrow width (FEA-3866)", () => {
  beforeEach(() => {
    mockWidth.mockReturnValue(360);
  });

  it("preserves the tree expand/collapse chevron in the row", () => {
    render(
      <DocumentRow
        isExpanded={false}
        item={ITEM}
        onToggleExpand={() => {}}
        visibleColumns={VISIBLE_COLUMNS}
      />
    );

    const chevron = screen.getByRole("button", { name: "Expand" });
    expect(chevron).toHaveAttribute("aria-expanded", "false");
  });

  it.each(["scaled-seed-document-21", "SES-8"])(
    "reserves a blank manual slug track for non-displayable %s",
    (slug) => {
      const { container } = render(
        <DocumentRow
          item={{
            kind: "document",
            data: makeArtifact({ slug, title: "Manual Document" }),
          }}
          placementLayout="manual"
          visibleColumns={VISIBLE_COLUMNS}
        />
      );

      expect(screen.queryByText(slug)).toBeNull();
      const slugTrack = container.querySelector("span.w-20");
      expect(slugTrack).toBeEmptyDOMElement();
      expect(slugTrack).toHaveAttribute("aria-hidden", "true");
      expect(
        screen.getByRole("link", { name: "Manual Document" })
      ).toBeVisible();
    }
  );

  it("keeps the typed slug track aligned in a manual grid row", () => {
    mockWidth.mockReturnValue(1024);
    const { container } = render(
      <DocumentRow
        item={{
          kind: "document",
          data: makeArtifact({ slug: "FEA-1", title: "Typed Issue" }),
        }}
        placementLayout="manual"
        visibleColumns={VISIBLE_COLUMNS}
      />
    );

    expect(container.querySelector("dl")).toBeNull();
    expect(screen.getByText("FEA-1")).toHaveClass("w-20");
    expect(screen.getByRole("link", { name: "Typed Issue" })).toBeVisible();
  });

  it("indents a child row's full title line one existing hierarchy slot", () => {
    render(
      <>
        <DocumentRow
          item={{
            kind: "document",
            data: makeArtifact({ slug: "PRD-1", title: "Parent Row" }),
          }}
          placementLayout="manual"
          visibleColumns={VISIBLE_COLUMNS}
        />
        <DocumentRow
          indentDepth={1}
          item={{
            kind: "document",
            data: makeArtifact({ slug: "PLN-1", title: "Child Row" }),
          }}
          placementLayout="manual"
          visibleColumns={VISIBLE_COLUMNS}
        />
      </>
    );

    const rootLine = screen.getByRole("link", {
      name: "Parent Row",
    }).parentElement;
    const childLine = screen.getByRole("link", {
      name: "Child Row",
    }).parentElement;
    expect(rootLine?.querySelector("[style='width: 28px;']")).toBeNull();
    expect(childLine?.firstElementChild).toHaveStyle({ width: "28px" });
    expect(childLine?.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("renders the grid, not a card, at desktop width (regression guard)", () => {
    mockWidth.mockReturnValue(1024);
    const { container } = render(
      <DocumentRow item={ITEM} visibleColumns={VISIBLE_COLUMNS} />
    );

    expect(container.querySelector("dl")).toBeNull();
    expect(container.querySelector(".grid")).not.toBeNull();
  });

  it("renders the grid row, never the retired legacy card", () => {
    const { container } = render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        <DocumentRow item={ITEM} visibleColumns={VISIBLE_COLUMNS} />
      </FeatureFlagAdapterProvider>
    );

    expect(container.querySelector("dl")).toBeNull();
    expect(container.querySelector(".grid")).not.toBeNull();
  });
});

describe("DocumentRow desktop grid tracks", () => {
  it("lets metadata tracks shrink before the title track", () => {
    expect(getDocumentRowGridTemplateColumns(3)).toBe(
      "minmax(350px, 1fr) minmax(80px, 124px) minmax(80px, 124px) minmax(80px, 124px) 88px"
    );
  });
});
