import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { TRACE_PREFIX_COUNTED_NOTE } from "@repo/app/shared/lib/trace-truncation-copy";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table";
import { render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CostAvailability } from "../../../../lib/cost-availability";
import { SESSIONS_AUTONOMY_COLUMN_ID } from "../../../../lib/sessions-table-columns";
import { SessionsTable } from "../../../sessions/session-detail-table";
import { createSessionTableRowFixture } from "../../../sessions/session-list-fixtures";
import { createAgentSessionDetailFixture } from "../../agent-session-detail-fixtures";
import {
  resolveSessionAutonomyExplanation,
  SessionAutonomyValue,
} from "../session-autonomy-value";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const NATURAL_LAYOUT_CONTAINER_PX = 4000;
const EM_DASH = "—";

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

function listAutonomyCell(list: HTMLElement): HTMLElement {
  const cell = list.querySelector<HTMLElement>(
    `[role="cell"][data-column-id="${SESSIONS_AUTONOMY_COLUMN_ID}"]`
  );
  if (!cell) {
    throw new Error("list did not render an autonomy cell");
  }
  return cell;
}

function emptyGlyphElements(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("*")].filter(
    (element) =>
      element.childElementCount === 0 && element.textContent?.trim() === EM_DASH
  );
}

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

function listRowFor(autonomy: number | null): SessionTableRow {
  return createSessionTableRowFixture({
    autonomy,
    branch: null,
    costAvailability: CostAvailability.NoUsage,
    costLabel: "$0.00",
    durationLabel: null,
    id: "ses-parity",
    lastActivityLabel: null,
    mergeStatusLabel: null,
    model: null,
    name: "agent/parity",
    pullRequestSummaryLabel: null,
    pullRequests: [],
    repo: "acme/app",
    startedLabel: null,
    status: "Working",
  });
}

let restoreContainerWidth: (() => void) | null = null;

beforeEach(() => {
  restoreContainerWidth = stubContainerWidthPx(NATURAL_LAYOUT_CONTAINER_PX);
});

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("ISS-5565: list and detail agree about an unrecorded autonomy", () => {
  it("renders the same shared empty glyph on both surfaces for one null-autonomy record", () => {
    const session = createAgentSessionDetailFixture({ autonomy: null });
    const shared = sharedEmptyGlyphClassName();

    const { container } = render(
      <>
        <div data-testid="list-surface">
          <SessionsTable
            items={[listRowFor(session.autonomy ?? null)]}
            mode="expanded"
            renderName={renderName}
          />
        </div>
        <div data-testid="detail-surface">
          <SessionAutonomyValue session={session} />
        </div>
      </>
    );

    const list = within(container).getByTestId("list-surface");
    const detail = within(container).getByTestId("detail-surface");

    const detailGlyphs = emptyGlyphElements(detail);
    const listGlyphs = emptyGlyphElements(listAutonomyCell(list));

    expect(detailGlyphs).toHaveLength(1);
    expect(detail.textContent).not.toContain("0/100");
    expect(detail.textContent).not.toContain("Unknown autonomy");

    expect(listGlyphs).toHaveLength(1);
    expect(detailGlyphs[0].className).toBe(listGlyphs[0].className);
    expect(detailGlyphs[0].className).toBe(shared);
  });

  it("still renders a measured autonomy on both surfaces, including a real zero", () => {
    const session = createAgentSessionDetailFixture({ autonomy: 0 });
    const { container } = render(
      <>
        <div data-testid="list-surface">
          <SessionsTable
            items={[listRowFor(0)]}
            mode="expanded"
            renderName={renderName}
          />
        </div>
        <div data-testid="detail-surface">
          <SessionAutonomyValue session={session} />
        </div>
      </>
    );

    const detail = within(container).getByTestId("detail-surface");
    expect(detail.textContent).toContain("0/100");
    expect(emptyGlyphElements(detail)).toHaveLength(0);

    const list = within(container).getByTestId("list-surface");
    expect(listAutonomyCell(list).textContent).toContain("0");
    expect(emptyGlyphElements(listAutonomyCell(list))).toHaveLength(0);
  });

  it("keeps a high measured autonomy rendering its tier word and score", () => {
    const session = createAgentSessionDetailFixture({ autonomy: 92 });
    const { container } = render(<SessionAutonomyValue session={session} />);
    expect(container.textContent).toBe("High autonomy | 92/100");
  });
});

describe("resolveSessionAutonomyExplanation: the value's one sentence", () => {
  it("says an unrecorded score was never recorded", () => {
    expect(resolveSessionAutonomyExplanation({ autonomy: null })).toBe(
      "Autonomy was not recorded for this session"
    );
  });

  it("qualifies a truncated score as a prefix count", () => {
    expect(
      resolveSessionAutonomyExplanation({
        autonomy: 41,
        autonomyTruncated: true,
      })
    ).toBe(`Autonomy was ${TRACE_PREFIX_COUNTED_NOTE}`);
  });

  it("keeps saying an unrecorded score was never recorded, not that it was cut short", () => {
    const sentence = resolveSessionAutonomyExplanation({
      autonomy: null,
      autonomyTruncated: true,
    });
    expect(sentence).toBe("Autonomy was not recorded for this session");
    expect(sentence).not.toContain(TRACE_PREFIX_COUNTED_NOTE);
  });

  it("has nothing to say about a whole-run score, even when the raw-event read was cut", () => {
    expect(resolveSessionAutonomyExplanation({ autonomy: 41 })).toBeUndefined();
    expect(
      resolveSessionAutonomyExplanation({
        ...createAgentSessionDetailFixture({
          autonomy: 41,
          eventsTruncated: true,
        }),
      })
    ).toBeUndefined();
  });
});
