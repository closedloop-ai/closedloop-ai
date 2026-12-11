import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { trackWidthsPx as widthsForTemplate } from "@repo/app/test/grid-track-geometry";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const ROWS: SessionTableRow[] = [
  createSessionTableRowFixture({
    autonomy: 88,
    branch: "fix/iss-5704-desktop-branch-detail",
    id: "session-1",
    repo: "closedloop-ai/closedloop-ai",
    status: "Active",
    user: { avatarUrl: null, name: "Pascoe Birchall" },
  }),
  createSessionTableRowFixture({
    autonomy: 74,
    branch: "test/iss-5593-sessions-detail",
    id: "session-2",
    repo: "closedloop-ai/closedloop-ai",
    status: "Active",
    user: { avatarUrl: null, name: "Marisol Ashgrove" },
  }),
];

const APP_CHROME_WIDTH_PX = 272;

const VIEWPORT_WIDTHS_PX = [1280, 1440, 1920] as const;

const RETIRED_WIDTH_BUDGET_FLAG_KEY = "grid-table-width-budget";

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function renderAt(
  containerWidthPx: number,
  element: ReactElement,
  { seedRetiredFlag } = { seedRetiredFlag: false }
) {
  restoreContainerWidth?.();
  restoreContainerWidth = stubContainerWidthPx(containerWidthPx);
  if (!seedRetiredFlag) {
    return render(element);
  }
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [RETIRED_WIDTH_BUDGET_FLAG_KEY],
      })}
    >
      {element}
    </FeatureFlagAdapterProvider>
  );
}

function headerRowElement(): HTMLElement {
  const headerRow = screen.getByText("Session").closest(".grid");
  if (!(headerRow instanceof HTMLElement)) {
    throw new Error("Could not find the sessions table header row");
  }
  return headerRow;
}

function renderedTableWidthPx(): number {
  return widthsForTemplate(headerRowElement().style.gridTemplateColumns).reduce(
    (total, width) => total + width,
    0
  );
}

function renderedHeaderLabels(): string[] {
  return [...headerRowElement().children]
    .map((cell) => cell.textContent?.trim() ?? "")
    .filter((label) => label.length > 0);
}

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function sessionsTable() {
  return <SessionsTable items={ROWS} mode="expanded" renderName={renderName} />;
}

describe("Sessions grid renders every column (ISS-6245)", () => {
  it.each(VIEWPORT_WIDTHS_PX)(
    "keeps the column the budget dropped first at a %spx viewport",
    (viewportWidthPx) => {
      renderAt(viewportWidthPx - APP_CHROME_WIDTH_PX, sessionsTable());
      const labels = renderedHeaderLabels();
      expect(labels).toContain("Repository");
      expect(labels).toEqual(
        expect.arrayContaining([
          "Session",
          "Status",
          TOTAL_ESTIMATED_COST_LABEL,
          "Owner",
        ])
      );
    }
  );

  it.each(VIEWPORT_WIDTHS_PX)(
    "overflows its container at a %spx viewport, so the host scrolls sideways",
    (viewportWidthPx) => {
      const containerWidthPx = viewportWidthPx - APP_CHROME_WIDTH_PX;
      renderAt(containerWidthPx, sessionsTable());
      expect(renderedTableWidthPx()).toBeGreaterThan(containerWidthPx);
    }
  );

  it("ignores a stale enabled value for the retired width-budget flag", () => {
    const containerWidthPx = 1440 - APP_CHROME_WIDTH_PX;
    renderAt(containerWidthPx, sessionsTable(), { seedRetiredFlag: true });
    expect(renderedHeaderLabels()).toContain("Repository");
    expect(renderedTableWidthPx()).toBeGreaterThan(containerWidthPx);
  });
});
