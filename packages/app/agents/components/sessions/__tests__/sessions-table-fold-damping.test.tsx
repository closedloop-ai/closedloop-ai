import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { stubResizableContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const LEAD_TRACK_MIN_PX_PATTERN = /^minmax\((\d+(?:\.\d+)?)px/;
const SETTLE_MS = 150;
const NARROW_WIDTH_PX = 1108;
const WIDER_WIDTH_PX = 1188;

const ROW: SessionTableRow = createSessionTableRowFixture({
  costLabel: "$772.39",
  harness: "Claude Code",
  id: "session-1",
  name: "Fold damping session",
  status: "Active",
});

function renderedLeadWidthPx(): number {
  const table = screen.getByRole("table");
  const template = (table.firstElementChild as HTMLElement).style
    .gridTemplateColumns;
  const lead = template.match(LEAD_TRACK_MIN_PX_PATTERN);
  if (!lead) {
    throw new Error(`No px leading track in rendered template: "${template}"`);
  }
  return Number(lead[1]);
}

function renderTable() {
  render(
    <AppCoreStoryProviders>
      <SessionsTable
        items={[ROW]}
        mode="expanded"
        renderName={(row, className) => (
          <span className={className}>{row.name}</span>
        )}
      />
    </AppCoreStoryProviders>
  );
}

describe("SessionsTable fold-fit damping (ISS-4906)", () => {
  let container: ReturnType<typeof stubResizableContainerWidthPx> | null = null;

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    container?.restore();
    container = null;
    vi.useRealTimers();
  });

  it("holds the fitted lead still while the width keeps changing", () => {
    container = stubResizableContainerWidthPx(NARROW_WIDTH_PX);
    renderTable();
    const settledLead = renderedLeadWidthPx();

    for (const width of [1128, 1148, 1168, WIDER_WIDTH_PX]) {
      act(() => container?.setWidth(width));
      act(() => {
        vi.advanceTimersByTime(SETTLE_MS - 1);
      });
      expect(renderedLeadWidthPx()).toBe(settledLead);
    }
  });

  it("re-fits once the width stops changing, so the fold still lands on a boundary at rest", () => {
    container = stubResizableContainerWidthPx(NARROW_WIDTH_PX);
    renderTable();
    const settledLead = renderedLeadWidthPx();

    act(() => container?.setWidth(WIDER_WIDTH_PX));
    act(() => {
      vi.advanceTimersByTime(SETTLE_MS);
    });

    expect(renderedLeadWidthPx()).not.toBe(settledLead);
  });
});
