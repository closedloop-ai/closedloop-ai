import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, describe, expect, it } from "vitest";
import { GroupedSectionsHarness } from "../stories/grid-table-v2-grouped-sections-demo";
import { ROWS } from "../stories/grid-table-v2-story-model";

const FIRST = ROWS[0];
const SECOND = ROWS[1];
const CASE_TIMEOUT_MS = 20_000;

afterEach(() => {
  cleanup();
});

describe("GroupedSectionsHarness favorites", () => {
  it(
    "adds then removes one row's favorite without touching another row",
    async () => {
      if (!(FIRST && SECOND)) {
        throw new Error("fixture needs two rows");
      }
      render(<GroupedSectionsHarness initialGroupBy="status" />);
      await userEvent.click(
        screen.getByRole("button", { name: `Add ${FIRST.title} to favorites` })
      );
      await userEvent.click(
        screen.getByRole("button", { name: `Add ${SECOND.title} to favorites` })
      );
      await userEvent.click(
        screen.getByRole("button", {
          name: `Remove ${FIRST.title} from favorites`,
        })
      );

      expect(
        screen.getByRole("button", { name: `Add ${FIRST.title} to favorites` })
      ).toBeTruthy();
      expect(
        screen.getByRole("button", {
          name: `Remove ${SECOND.title} from favorites`,
        })
      ).toBeTruthy();
    },
    CASE_TIMEOUT_MS
  );
});
