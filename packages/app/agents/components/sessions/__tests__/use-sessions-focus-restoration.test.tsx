import {
  buildCellKey,
  LEAD_CELL_COLUMN_KEY,
} from "@repo/design-system/lib/grid-table-v2-rows";
import { render } from "@testing-library/react";
import { useRef } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  rememberOpenedSessionRow,
  SESSIONS_FOCUS_RESTORATION_OFF,
  SESSIONS_FOCUS_RESTORATION_ON,
  SESSIONS_FOCUS_RESTORATION_PENDING,
  takeOpenedSessionRow,
  useSessionsFocusRestoration,
} from "../use-sessions-focus-restoration";

const TAB_STOP_TEST_ID = "tab-stop";
const OTHER_CELL_TEST_ID = "other-cell";
const OUTSIDE_TEST_ID = "outside";
const RESUME_PROBE_TEST_ID = "resume-probe";
const NO_RESUME = "none";
const OPENED_ROW_ID = "ses-opened";

type GateShape = { gateSettled: boolean; restoreFocus: boolean };

function Harness({
  gateSettled,
  pageIndex,
  pageSettled,
  restoreFocus,
}: {
  gateSettled: boolean;
  pageIndex: number;
  pageSettled: boolean;
  restoreFocus: boolean;
}) {
  const regionRef = useRef<HTMLDivElement>(null);
  const resumeCellKey = useSessionsFocusRestoration({
    gateSettled,
    pageIndex,
    pageSettled,
    regionRef,
    restoreFocus,
  });
  return (
    <div>
      <div data-testid={RESUME_PROBE_TEST_ID}>{resumeCellKey ?? NO_RESUME}</div>
      <div ref={regionRef}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: standing in for a
            grid cell, which carries exactly this roving tabindex. */}
        <div data-grid-cell="" data-testid={TAB_STOP_TEST_ID} tabIndex={0} />
        <div data-grid-cell="" data-testid={OTHER_CELL_TEST_ID} tabIndex={-1} />
      </div>
      <button data-testid={OUTSIDE_TEST_ID} type="button">
        Next page
      </button>
    </div>
  );
}

function renderHarness(gate: GateShape, pageIndex = 0, pageSettled = true) {
  const result = render(
    <Harness {...gate} pageIndex={pageIndex} pageSettled={pageSettled} />
  );
  const show = (
    next: GateShape,
    nextPageIndex: number,
    nextPageSettled = true
  ) =>
    result.rerender(
      <Harness
        {...next}
        pageIndex={nextPageIndex}
        pageSettled={nextPageSettled}
      />
    );
  return {
    ...result,
    show,
    turnPage: () => show(gate, 1),
  };
}

function offeredResumeKey(): string {
  const probe = document.querySelector(
    `[data-testid="${RESUME_PROBE_TEST_ID}"]`
  );
  if (!probe) {
    throw new Error("the harness rendered no resume probe");
  }
  return probe.textContent ?? "";
}

beforeEach(() => {
  takeOpenedSessionRow();
});

describe("useSessionsFocusRestoration page turn", () => {
  it("takes focus back to the grid's tab stop when it fell to the body", () => {
    const { getByTestId, turnPage } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_ON
    );
    getByTestId(OTHER_CELL_TEST_ID).focus();
    getByTestId(OTHER_CELL_TEST_ID).blur();
    expect(document.activeElement).toBe(document.body);

    turnPage();

    expect(document.activeElement).toBe(getByTestId(TAB_STOP_TEST_ID));
  });

  it("leaves focus alone when something else already holds it", () => {
    const { getByTestId, turnPage } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_ON
    );
    const survivor = getByTestId(OTHER_CELL_TEST_ID);
    survivor.focus();

    turnPage();

    expect(document.activeElement).toBe(survivor);
  });

  it("does not take focus that was never in the grid", () => {
    const { getByTestId, turnPage } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_ON
    );
    expect(document.activeElement).toBe(document.body);

    turnPage();

    expect(document.activeElement).toBe(document.body);
    expect(getByTestId(TAB_STOP_TEST_ID)).not.toBe(document.activeElement);
  });

  it("does not take focus back after the reader has left the grid", () => {
    const { getByTestId, turnPage } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_ON
    );
    getByTestId(OTHER_CELL_TEST_ID).focus();
    getByTestId(OUTSIDE_TEST_ID).focus();
    getByTestId(OUTSIDE_TEST_ID).blur();

    turnPage();

    expect(document.activeElement).toBe(document.body);
  });

  it("takes focus back on the first page turn after the gate opens mid-visit", () => {
    const { getByTestId, show } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_PENDING
    );
    getByTestId(OTHER_CELL_TEST_ID).focus();
    getByTestId(OTHER_CELL_TEST_ID).blur();
    expect(document.activeElement).toBe(document.body);

    show(SESSIONS_FOCUS_RESTORATION_ON, 1);

    expect(document.activeElement).toBe(getByTestId(TAB_STOP_TEST_ID));
  });

  it("restores nothing while the gate is closed", () => {
    const { getByTestId, turnPage } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_OFF
    );
    getByTestId(OTHER_CELL_TEST_ID).focus();
    getByTestId(OTHER_CELL_TEST_ID).blur();

    turnPage();

    expect(document.activeElement).toBe(document.body);
  });
});

describe("useSessionsFocusRestoration resume consumption", () => {
  it("offers the remembered row once the gate settles open after the first render", () => {
    rememberOpenedSessionRow(OPENED_ROW_ID);

    const { show } = renderHarness(SESSIONS_FOCUS_RESTORATION_PENDING);

    expect(offeredResumeKey()).toBe(NO_RESUME);

    show(SESSIONS_FOCUS_RESTORATION_ON, 0);

    expect(offeredResumeKey()).toBe(
      buildCellKey(OPENED_ROW_ID, LEAD_CELL_COLUMN_KEY)
    );
  });

  it("leaves the remembered row in the store while the gate is settled closed", () => {
    rememberOpenedSessionRow(OPENED_ROW_ID);

    renderHarness(SESSIONS_FOCUS_RESTORATION_OFF);

    expect(offeredResumeKey()).toBe(NO_RESUME);
    expect(takeOpenedSessionRow()).toBe(OPENED_ROW_ID);
  });

  it("spends the resume on a page turn taken before the gate answers", () => {
    rememberOpenedSessionRow(OPENED_ROW_ID);

    const first = renderHarness(SESSIONS_FOCUS_RESTORATION_PENDING);
    first.show(SESSIONS_FOCUS_RESTORATION_PENDING, 1);
    first.show(SESSIONS_FOCUS_RESTORATION_ON, 1);
    expect(offeredResumeKey()).toBe(NO_RESUME);
    first.unmount();

    renderHarness(SESSIONS_FOCUS_RESTORATION_ON);

    expect(offeredResumeKey()).toBe(NO_RESUME);
  });

  it("keeps the resume when the page index moves before the surface settles", () => {
    rememberOpenedSessionRow(OPENED_ROW_ID);

    const { show } = renderHarness(
      SESSIONS_FOCUS_RESTORATION_PENDING,
      0,
      false
    );
    show(SESSIONS_FOCUS_RESTORATION_PENDING, 3, false);
    show(SESSIONS_FOCUS_RESTORATION_PENDING, 3, true);

    show(SESSIONS_FOCUS_RESTORATION_ON, 3, true);

    expect(offeredResumeKey()).toBe(
      buildCellKey(OPENED_ROW_ID, LEAD_CELL_COLUMN_KEY)
    );
  });

  it("still spends the resume on a turn taken after the surface settles", () => {
    rememberOpenedSessionRow(OPENED_ROW_ID);

    const { show } = renderHarness(SESSIONS_FOCUS_RESTORATION_ON, 0, false);
    show(SESSIONS_FOCUS_RESTORATION_ON, 3, true);
    expect(offeredResumeKey()).toBe(
      buildCellKey(OPENED_ROW_ID, LEAD_CELL_COLUMN_KEY)
    );

    show(SESSIONS_FOCUS_RESTORATION_ON, 4, true);

    expect(offeredResumeKey()).toBe(NO_RESUME);
  });

  it("spends the resume on a page turn and does not re-offer it on the way back", () => {
    rememberOpenedSessionRow(OPENED_ROW_ID);

    const { show } = renderHarness(SESSIONS_FOCUS_RESTORATION_ON);
    expect(offeredResumeKey()).toBe(
      buildCellKey(OPENED_ROW_ID, LEAD_CELL_COLUMN_KEY)
    );

    show(SESSIONS_FOCUS_RESTORATION_ON, 1);
    expect(offeredResumeKey()).toBe(NO_RESUME);

    show(SESSIONS_FOCUS_RESTORATION_ON, 0);

    expect(offeredResumeKey()).toBe(NO_RESUME);
  });
});
