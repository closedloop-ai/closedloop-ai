import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SessionsSeamCellRenderer } from "@repo/app/agents/lib/session-list-row";
import { SESSIONS_SEAM_REQUIRED_COLUMN_IDS } from "@repo/app/agents/lib/sessions-column-visibility";
import {
  SESSIONS_COLUMN_SPECS,
  SESSIONS_COST_COLUMN_ID,
  SESSIONS_UPDATED_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { artifactStatusFullLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { fireEvent, render, screen } from "@testing-library/react";
import { isValidElement, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { CostAvailability } from "../../../lib/cost-availability";
import { renderSessionCell as renderSharedCell } from "../session-cell-renderers";
import { SESSION_COST_CELL_TEST_ID } from "../session-cost-cell";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { createSessionsListSurfaceRenderers } from "../sessions-list-surface-renderers";
import {
  renderSessionGridCell as renderGridCell,
  renderSessionCell as renderSurfaceCell,
} from "../sessions-list-surface-rows";

const NON_SEAM_COLUMN_COUNT = 15;

const NO_SEAMS: ReadonlyMap<string, SessionsSeamCellRenderer> = new Map();

function shapeOf(node: ReactNode): unknown {
  if (!isValidElement(node)) {
    return { literal: node ?? null };
  }
  const { children, ...rest } = (node.props ?? {}) as Record<string, unknown>;
  return {
    type:
      typeof node.type === "function"
        ? (node.type.name ?? "anonymous")
        : String(node.type),
    props: rest,
    hasChildren: children !== undefined,
  };
}

const ROW = createSessionTableRowFixture();

describe("Sessions cell rendering is one renderer, not two", () => {
  const shared = SESSIONS_COLUMN_SPECS.filter(
    (spec) => !SESSIONS_SEAM_REQUIRED_COLUMN_IDS.has(spec.id)
  );

  it("covers every non-seam column in the canonical geometry", () => {
    expect(shared.length).toBe(NON_SEAM_COLUMN_COUNT);
  });

  it.each(shared.map((spec) => [spec.id] as const))(
    "renders %s identically on the v2 surface and the shared renderer",
    (columnId) => {
      const viaSurface = renderSurfaceCell(columnId, ROW, NO_SEAMS);
      const viaShared = renderSharedCell(columnId, ROW);

      expect(
        viaShared,
        `${columnId} is not claimed by the shared renderer, so the v2 surface falls back to a plain text cell`
      ).not.toBeNull();
      expect(shapeOf(viaSurface)).toEqual(shapeOf(viaShared));
    }
  );

  it("still lets a host seam win over the shared renderer", () => {
    const seamId = [...SESSIONS_SEAM_REQUIRED_COLUMN_IDS][0] as string;
    const seams = new Map<string, SessionsSeamCellRenderer>([
      [seamId, () => <span data-testid="seam" />],
    ]);

    expect(shapeOf(renderSurfaceCell(seamId, ROW, seams))).toEqual(
      shapeOf(<span data-testid="seam" />)
    );
  });
});

describe("Sessions narrow lead status", () => {
  it("adds the canonical status icon only through the narrow lead renderer", () => {
    const renderers = createSessionsListSurfaceRenderers({
      customFieldColumns: [],
      customFields: undefined,
      seamRenderers: NO_SEAMS,
    });
    const narrow = render(
      renderers.renderGridLead(ROW, { isNarrowList: true })
    );
    const statusLabel = artifactStatusFullLabel(
      sessionStatusView(ROW.id, ROW.status, ROW.rawStatus)
    );

    expect(screen.getByLabelText(statusLabel)).toBeInTheDocument();
    narrow.unmount();

    render(renderers.renderGridLead(ROW, { isNarrowList: false }));
    expect(screen.queryByLabelText(statusLabel)).toBeNull();
  });

  it("reads an unrecognized raw status as the Active the wide pill shows (ISS-10364)", () => {
    const renderers = createSessionsListSurfaceRenderers({
      customFieldColumns: [],
      customFields: undefined,
      seamRenderers: NO_SEAMS,
    });
    const skewedRow = createSessionTableRowFixture({
      rawStatus: UNRECOGNIZED_RAW_STATUS,
      status: SESSION_STATUS.ACTIVE,
    });
    render(renderers.renderGridLead(skewedRow, { isNarrowList: true }));

    const activeLabel = artifactStatusFullLabel(
      sessionStatusView(skewedRow.id, SESSION_STATUS.ACTIVE)
    );
    expect(screen.getByLabelText(activeLabel)).toBeInTheDocument();
    expect(screen.queryByLabelText(UNKNOWN_STATUS_LABEL_RE)).toBeNull();
  });
});

const UNRECOGNIZED_RAW_STATUS = "not-a-session-status";
const UNKNOWN_STATUS_LABEL_RE = /Unknown/;

describe("renderSessionGridCell cost alignment", () => {
  const alignedSpans = (container: HTMLElement) =>
    container.querySelectorAll(".justify-end");

  it("right-aligns the Cost figure on the grid", () => {
    const { container } = render(
      renderGridCell(SESSIONS_COST_COLUMN_ID, ROW, NO_SEAMS)
    );

    expect(alignedSpans(container)).toHaveLength(1);

    expect(alignedSpans(container)[0]?.textContent).toContain("$4.12");
  });

  it("right-aligns the no-usage dash too, not only the figure", () => {
    const { container } = render(
      renderGridCell(
        SESSIONS_COST_COLUMN_ID,
        { ...ROW, costAvailability: CostAvailability.NoUsage },
        NO_SEAMS
      )
    );

    expect(alignedSpans(container)).toHaveLength(1);
  });

  it("leaves a non-numeric column unaligned", () => {
    const { container } = render(
      renderGridCell(SESSIONS_UPDATED_COLUMN_ID, ROW, NO_SEAMS)
    );

    expect(alignedSpans(container)).toHaveLength(0);

    expect(container.textContent).not.toBe("");
  });
});

describe("v2 Cost keeps the explanation on a non-figure row", () => {
  const explained = [
    [CostAvailability.Unavailable, "No pricing data for this model"],
    [CostAvailability.NoTokenUsage, "No token usage recorded to price"],
  ] as const;

  it.each(explained)(
    "surfaces the %s tooltip on the v2 grid",
    async (availability, tooltip) => {
      render(
        renderGridCell(
          SESSIONS_COST_COLUMN_ID,
          {
            ...ROW,
            costAvailability: availability,
            costLabel: "—",
            costTooltip: tooltip,
          },
          NO_SEAMS
        )
      );

      const trigger = screen.getByTestId(SESSION_COST_CELL_TEST_ID);
      expect(trigger.tagName).toBe("BUTTON");

      fireEvent.focus(trigger);

      expect(await screen.findByRole("tooltip")).toHaveTextContent(tooltip);
    }
  );

  it("gives a priced row no tooltip control to explain away a real figure", () => {
    render(renderGridCell(SESSIONS_COST_COLUMN_ID, ROW, NO_SEAMS));

    const cell = screen.getByTestId(SESSION_COST_CELL_TEST_ID);
    expect(cell.tagName).toBe("SPAN");
    expect(cell).toHaveTextContent("$4.12");
  });

  it("keeps a no-usage row as the shared empty glyph, not an explained dash", () => {
    const { container } = render(
      renderGridCell(
        SESSIONS_COST_COLUMN_ID,
        { ...ROW, costAvailability: CostAvailability.NoUsage },
        NO_SEAMS
      )
    );

    expect(screen.queryByTestId(SESSION_COST_CELL_TEST_ID)).toBeNull();
    expect(container.querySelector("button")).toBeNull();
  });
});
