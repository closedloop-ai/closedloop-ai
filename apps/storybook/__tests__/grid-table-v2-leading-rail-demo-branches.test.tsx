import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, describe, expect, it } from "vitest";
import { ROWS } from "../stories/grid-table-v2-story-model";
import { LeadingRailDemo } from "../stories/support/grid-table-v2-leading-rail-demo";

const FIRST = ROWS[0];
const SECOND = ROWS[1];
const DRAG_HANDLE_PATTERN = /^Drag to reorder /;
const CASE_TIMEOUT_MS = 20_000;

afterEach(() => {
  cleanup();
});

describe("LeadingRailDemo", () => {
  it(
    "un-favorites a row it favorited, leaving other rows untouched",
    async () => {
      if (!(FIRST && SECOND)) {
        throw new Error("fixture needs two rows");
      }
      render(<LeadingRailDemo showHandle={false} />);
      await userEvent.click(
        screen.getByRole("button", { name: `Add ${FIRST.title} to favorites` })
      );
      expect(
        screen.getByRole("button", {
          name: `Remove ${FIRST.title} from favorites`,
        })
      ).toBeTruthy();

      await userEvent.click(
        screen.getByRole("button", {
          name: `Remove ${FIRST.title} from favorites`,
        })
      );
      expect(
        screen.getByRole("button", { name: `Add ${FIRST.title} to favorites` })
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: `Add ${SECOND.title} to favorites` })
      ).toBeTruthy();
    },
    CASE_TIMEOUT_MS
  );

  it("draws a drag handle per row only when showHandle is on", () => {
    render(<LeadingRailDemo showHandle={false} />);
    expect(
      screen.queryAllByRole("button", { name: DRAG_HANDLE_PATTERN })
    ).toHaveLength(0);
    cleanup();
    render(<LeadingRailDemo showHandle />);
    expect(
      screen.getAllByRole("button", { name: DRAG_HANDLE_PATTERN })
    ).toHaveLength(ROWS.length);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});
