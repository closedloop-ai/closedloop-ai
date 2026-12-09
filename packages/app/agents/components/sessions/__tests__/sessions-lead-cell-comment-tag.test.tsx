import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";
import { SyncedSessionsTable } from "../synced-sessions-table";
import {
  getGridCellForSessionName,
  renderWithFlags,
} from "./synced-sessions-table.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const DISCUSSED_COMMENT_COUNT = 3;
const DISCUSSED_TAG_TEXT = "3 comments";
const SINGLE_TAG_TEXT = "1 comment";

const LEAD_COLUMN_HEADER = "Session";
const DISCUSSED_NAME = "Discussed Session";
const SINGLE_COMMENT_NAME = "Single Comment Session";
const COUNTED_ZERO_NAME = "Counted Zero Session";
const UNCOUNTED_NAME = "Uncounted Session";

function buildRows() {
  return [
    createAgentSessionListItemFixture({
      id: "session-discussed",
      name: DISCUSSED_NAME,
      commentCount: DISCUSSED_COMMENT_COUNT,
    }),
    createAgentSessionListItemFixture({
      id: "session-single",
      name: SINGLE_COMMENT_NAME,
      commentCount: 1,
    }),
    createAgentSessionListItemFixture({
      id: "session-counted-zero",
      name: COUNTED_ZERO_NAME,
      commentCount: 0,
    }),
    createAgentSessionListItemFixture({
      id: "session-uncounted",
      name: UNCOUNTED_NAME,
    }),
  ];
}

function renderTable() {
  renderWithFlags(
    <SyncedSessionsTable
      getSessionHref={(item) => `/sessions/${item.id}`}
      items={buildRows()}
      mode="expanded"
    />,
    []
  );
}

describe("Sessions lead cell comment-count tag", () => {
  it("tags only the rows that have comments, and names the number for a screen reader", () => {
    renderTable();

    const discussedLead = getGridCellForSessionName(
      DISCUSSED_NAME,
      LEAD_COLUMN_HEADER
    );
    expect(within(discussedLead).getByText(DISCUSSED_TAG_TEXT)).toBeVisible();
    expect(discussedLead.textContent).toContain(
      String(DISCUSSED_COMMENT_COUNT)
    );
    expect(
      within(
        getGridCellForSessionName(SINGLE_COMMENT_NAME, LEAD_COLUMN_HEADER)
      ).getByText(SINGLE_TAG_TEXT)
    ).toBeVisible();

    expect(leadCellText(COUNTED_ZERO_NAME)).toBe(COUNTED_ZERO_NAME);

    expect(leadCellText(UNCOUNTED_NAME)).toBe(UNCOUNTED_NAME);
  });

  it("renders no tag for a count that cannot be a cardinality", () => {
    for (const badCount of [-2, 1.5, Number.POSITIVE_INFINITY, Number.NaN]) {
      const { unmount } = renderWithFlags(
        <SyncedSessionsTable
          getSessionHref={(item) => `/sessions/${item.id}`}
          items={[
            createAgentSessionListItemFixture({
              id: "session-corrupt",
              name: DISCUSSED_NAME,
              commentCount: badCount,
            }),
          ]}
          mode="expanded"
        />,
        []
      );

      expect(leadCellText(DISCUSSED_NAME)).toBe(DISCUSSED_NAME);
      unmount();
    }
  });
});

function leadCellText(sessionName: string): string {
  return (
    getGridCellForSessionName(sessionName, LEAD_COLUMN_HEADER).textContent ?? ""
  ).trim();
}
