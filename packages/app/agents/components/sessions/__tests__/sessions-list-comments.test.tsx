import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentSessionToSessionTableRow } from "../../../lib/session-table-row";
import { createAgentSessionListItemFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

let restoreWidth: () => void;
beforeEach(() => {
  restoreWidth = stubContainerWidthPx(1440);
});
afterEach(() => restoreWidth());
pinSessionFixtureClock();

describe("Sessions list Comments (ISS-12661)", () => {
  it.each([
    [3, "3 comments"],
    [0, "No comments"],
    [undefined, "comments unavailable"],
  ] as const)(
    "carries the producer's %s count to the shared list",
    (count, label) => {
      const item = createAgentSessionListItemFixture();
      if (count !== undefined) {
        item.commentCount = count;
      }
      const row = agentSessionToSessionTableRow(item, null);
      render(<SessionsListSurfaceV2 rows={[row]} usage={undefined} />);
      fireEvent.pointerDown(screen.getByRole("button", { name: "Options" }), {
        button: 0,
        ctrlKey: false,
      });
      fireEvent.click(screen.getByRole("menuitem", { name: "Comments" }));
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      expect(
        screen.getByRole("columnheader", { name: "Comments" })
      ).toBeVisible();
      expect(screen.getByText(label)).toBeInTheDocument();
      if (count === undefined) {
        expect(Object.hasOwn(row, "commentCount")).toBe(false);
      }
    }
  );
});
