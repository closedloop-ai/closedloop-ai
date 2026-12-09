import { ArtifactTagAvailability } from "@repo/api/src/types/tag";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSIONS_TAGS_COLUMN_ID } from "../../../lib/sessions-table-columns";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const ROWS: SessionTableRow[] = [
  createSessionTableRowFixture({
    id: "session-1",
    name: "Session One",
    status: "Active",
    tagAvailability: ArtifactTagAvailability.Available,
    tags: [],
  }),
];

function renderTagsSeam(row: SessionTableRow) {
  return (
    <span data-testid="host-tags-renderer">
      tags-seam <button type="button">Edit tags for {row.name}</button>
    </span>
  );
}

const CONTROLLED_VIEW_WITH_TAGS = {
  value: {
    sortBy: null,
    sortDir: "asc" as const,
    grouping: EMPTY_TABLE_GROUPING,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    dateRange: DEFAULT_DATE_RANGE,
    visibleColumnIds: new Set(["status", SESSIONS_TAGS_COLUMN_ID]),
    page: 0,
    scopeUserId: null,
  },
  onChange: () => undefined,
};

let restoreContainerWidth: (() => void) | null = null;
let restoreViewport: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
  restoreViewport?.();
  restoreViewport = null;
});

pinSessionFixtureClock();

function renderSurface(
  options: { narrow?: boolean; renderTags?: boolean } = {}
) {
  restoreContainerWidth = stubContainerWidthPx(options.narrow ? 390 : 1440);
  if (options.narrow) {
    restoreViewport = stubResponsiveNarrowViewport(true).restore;
  }
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: options.narrow ? [] : [],
      })}
    >
      <SessionsListSurfaceV2
        controlledView={CONTROLLED_VIEW_WITH_TAGS}
        mode={options.narrow ? "compact" : undefined}
        renderTags={options.renderTags === false ? undefined : renderTagsSeam}
        rows={ROWS}
        usage={undefined}
      />
    </FeatureFlagAdapterProvider>
  );
}

describe("SessionsListSurfaceV2 Tags column reaches the grid, not only the menu", () => {
  it("renders the Tags column when the host wired the seam", () => {
    const { container } = renderSurface();

    expect(
      container.querySelector(`[data-column-id="${SESSIONS_TAGS_COLUMN_ID}"]`)
    ).not.toBeNull();
    expect(container.textContent).toContain("tags-seam");
    expect(container.querySelector('[data-column-id="repo"]')).toBeNull();
  });

  it("drops the Tags column when the host did not wire the seam", () => {
    const { container } = renderSurface({ renderTags: false });

    expect(
      container.querySelector(`[data-column-id="${SESSIONS_TAGS_COLUMN_ID}"]`)
    ).toBeNull();
    expect(container.querySelector('[data-column-id="status"]')).not.toBeNull();
  });

  it("renders the Tags column at a narrow width when it is checked visible", () => {
    const { container } = renderSurface({ narrow: true });

    expect(container.querySelector('[role="grid"]')).not.toBeNull();
    expect(
      container.querySelector(`[data-column-id="${SESSIONS_TAGS_COLUMN_ID}"]`)
    ).not.toBeNull();
    expect(screen.getByTestId("host-tags-renderer")).toBeInTheDocument();
  });
});
