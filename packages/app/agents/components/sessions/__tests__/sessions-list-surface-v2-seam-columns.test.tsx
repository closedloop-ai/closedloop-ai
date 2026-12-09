import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS,
  SESSIONS_SEAM_REQUIRED_COLUMN_IDS,
} from "../../../lib/sessions-column-visibility";
import { SESSIONS_DATA_COLUMN_ORDER } from "../../../lib/sessions-table-columns";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const ROWS: SessionTableRow[] = [
  createSessionTableRowFixture({
    autonomy: 88,
    branch: "fix/seam-required-columns",
    id: "session-1",
    repo: "closedloop-ai/closedloop-ai",
    status: "Active",
    user: { avatarUrl: null, name: "Pascoe Birchall" },
  }),
  createSessionTableRowFixture({
    autonomy: 41,
    branch: "chore/second-row",
    id: "session-2",
    repo: "closedloop-ai/closedloop-ai",
    status: "Completed",
    user: { avatarUrl: null, name: "Marisol Ashgrove" },
  }),
];

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

pinSessionFixtureClock();

describe("SessionsListSurfaceV2 seam-required columns", () => {
  it("renders exactly the columns it can fill, and no seam-required column", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = render(
      <SessionsListSurfaceV2 rows={ROWS} usage={undefined} />
    );

    for (const columnId of SESSIONS_SEAM_REQUIRED_COLUMN_IDS) {
      expect(
        container.querySelector(`[data-column-id="${columnId}"]`)
      ).toBeNull();
    }

    for (const columnId of ["status", "owner", "autonomy", "repo"]) {
      expect(
        container.querySelector(`[data-column-id="${columnId}"]`)
      ).not.toBeNull();
    }

    const rendered = new Set(
      Array.from(container.querySelectorAll("[data-column-id]"))
        .map((element) => element.getAttribute("data-column-id"))
        .filter(
          (id): id is string =>
            id !== null && SESSIONS_DATA_COLUMN_ORDER.includes(id)
        )
    );

    expect(rendered).toEqual(new Set(SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS));
    for (const columnId of SESSIONS_SEAM_REQUIRED_COLUMN_IDS) {
      expect(SESSIONS_DEFAULT_VISIBLE_COLUMN_IDS).not.toContain(columnId);
    }
  });

  it("drops a seam-required column a controlling host asks for", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = render(
      <SessionsListSurfaceV2
        controlledView={{
          value: {
            sortBy: null,
            sortDir: "asc",
            grouping: EMPTY_TABLE_GROUPING,
            facets: DEFAULT_SESSION_FACET_FILTERS,
            dateRange: DEFAULT_DATE_RANGE,
            visibleColumnIds: new Set([
              "status",
              ...SESSIONS_SEAM_REQUIRED_COLUMN_IDS,
            ]),
            page: 0,
            scopeUserId: null,
          },
          onChange: () => undefined,
        }}
        rows={ROWS}
        usage={undefined}
      />
    );

    for (const columnId of SESSIONS_SEAM_REQUIRED_COLUMN_IDS) {
      expect(
        container.querySelector(`[data-column-id="${columnId}"]`)
      ).toBeNull();
    }
    expect(container.querySelector('[data-column-id="status"]')).not.toBeNull();
  });
});
