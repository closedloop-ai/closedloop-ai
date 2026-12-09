import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CostAvailability } from "../../../lib/cost-availability";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const NATURAL_LAYOUT_CONTAINER_PX = 4000;

const EM_DASH = "—";

const EMPTY_DIMENSION_ROW: SessionTableRow = createSessionTableRowFixture({
  autonomy: null,
  branch: null,
  costAvailability: CostAvailability.NoUsage,
  costLabel: "$0.00",
  durationLabel: null,
  id: "ses-empty",
  lastActivityLabel: null,
  model: null,
  name: "agent/no-signal",
  repo: "acme/app",
  startedLabel: null,
  status: "Working",
  user: { avatarUrl: null, name: "Pascoe Birchall" },
});

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function sharedEmptyGlyphClassName(): string {
  const { container, unmount } = render(<GridEmptyValue />);
  const span = container.querySelector("span");
  if (!span) {
    throw new Error("GridEmptyValue did not render a span");
  }
  const className = span.className;
  unmount();
  return className;
}

function emptyGlyphElements(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      element.childElementCount === 0 && element.textContent?.trim() === EM_DASH
  );
}

let restoreContainerWidth: (() => void) | null = null;

describe("SessionsTable empty-value glyph parity (ISS-4996)", () => {
  beforeEach(() => {
    restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);
  });

  afterEach(() => {
    restoreContainerWidth?.();
    restoreContainerWidth = null;
  });

  it("renders one shared empty glyph for every null-valued dimension in the row", () => {
    const { container } = render(
      <SessionsTable
        items={[EMPTY_DIMENSION_ROW]}
        mode="expanded"
        renderName={renderName}
      />
    );

    const glyphs = emptyGlyphElements(container);
    const distinctClassNames = new Set(glyphs.map((el) => el.className));

    expect(glyphs.length).toBeGreaterThan(1);
    expect(distinctClassNames.size).toBe(1);
    expect([...distinctClassNames][0]).toBe(sharedEmptyGlyphClassName());
  });

  it("routes the Started and Last-active cells specifically through that sentinel", () => {
    const shared = sharedEmptyGlyphClassName();
    const { container } = render(
      <SessionsTable
        items={[{ ...EMPTY_DIMENSION_ROW, autonomy: 88 }]}
        mode="expanded"
        renderName={renderName}
        visibleColumns={new Set(["started", "lastActivity"])}
      />
    );

    expect(screen.getByText("Started")).toBeTruthy();
    expect(screen.getByText("Last active")).toBeTruthy();

    const glyphs = emptyGlyphElements(container);
    expect(glyphs).toHaveLength(2);
    for (const glyph of glyphs) {
      expect(glyph.className).toBe(shared);
    }
  });
});
