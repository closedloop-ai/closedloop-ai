import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSIONS_AUTONOMY_COLUMN_ID } from "../../../lib/sessions-table-columns";
import { SESSION_AUTONOMY_CHIP_TEST_ID } from "../session-cell-chips";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const NATURAL_LAYOUT_CONTAINER_PX = 4000;

const TWO_SURFACE_MOUNT_TIMEOUT_MS = 20_000;

const ROWS: SessionTableRow[] = [
  createSessionTableRowFixture({ autonomy: 88, id: "ses-high" }),
  createSessionTableRowFixture({ autonomy: 50, id: "ses-mixed" }),
  createSessionTableRowFixture({ autonomy: 12, id: "ses-guided" }),
  createSessionTableRowFixture({ autonomy: 0, id: "ses-floor" }),
  createSessionTableRowFixture({ autonomy: null, id: "ses-unscored" }),
];

const EXPECTED_TIER_WORDS = ["High", "Mixed", "Guided", "Guided"];

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function autonomyChipLabels(container: HTMLElement): string[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      `[data-testid="${SESSION_AUTONOMY_CHIP_TEST_ID}"]`
    ),
  ].map((element) => element.textContent?.trim() ?? "");
}

function autonomyCells(container: HTMLElement): HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      `[data-column-id="${SESSIONS_AUTONOMY_COLUMN_ID}"]`
    ),
  ].filter((element) => element.getAttribute("role") !== "columnheader");
}

function sharedEmptyGlyphClassName(): string {
  const { container, unmount } = render(<GridEmptyValue />);
  const span = container.querySelector("span");
  if (!span) {
    throw new Error("GridEmptyValue did not render a span");
  }
  const { className } = span;
  unmount();
  return className;
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

pinSessionFixtureClock();

describe("SessionsListSurfaceV2 autonomy cell", () => {
  it(
    "renders the shared tier chip, matching the shipped Sessions table",
    () => {
      restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);

      const surface = render(
        <SessionsListSurfaceV2 rows={ROWS} usage={undefined} />
      );
      const table = render(
        <SessionsTable items={ROWS} mode="expanded" renderName={renderName} />
      );

      const surfaceLabels = autonomyChipLabels(surface.container);
      const tableLabels = autonomyChipLabels(table.container);

      expect(surfaceLabels).toEqual(EXPECTED_TIER_WORDS);
      expect(surfaceLabels).toEqual(tableLabels);

      const cells = autonomyCells(surface.container);
      expect(cells).toHaveLength(ROWS.length);
      const unscoredCell = cells.at(-1);
      if (!unscoredCell) {
        throw new Error("surface rendered no autonomy cells");
      }
      expect(
        unscoredCell.querySelector(
          `[data-testid="${SESSION_AUTONOMY_CHIP_TEST_ID}"]`
        )
      ).toBeNull();
      expect(unscoredCell.querySelector("span")?.className).toBe(
        sharedEmptyGlyphClassName()
      );

      const surfaceText = surface.container.textContent ?? "";
      for (const score of [88, 50, 12, 0]) {
        expect(surfaceText).toContain(`Autonomy score ${score} of 100`);
      }
    },
    TWO_SURFACE_MOUNT_TIMEOUT_MS
  );
});
