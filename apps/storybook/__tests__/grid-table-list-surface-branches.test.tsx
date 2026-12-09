import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { composeStory } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import listSurfaceMeta, {
  MeasuredExpanded as measuredExpandedStory,
} from "../stories/grid-table-list-surface.stories";

const MeasuredExpanded = composeStory(measuredExpandedStory, listSurfaceMeta);
const HOST_TEST_ID = "grid-table-measured-width-host";
const CASE_TIMEOUT_MS = 20_000;

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
});

describe("MeasuredExpanded", () => {
  it(
    "asserts the expanded toolbar and grid once the host reports a real width",
    async () => {
      const rect = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockReturnValue(new DOMRect(0, 0, CARD_FALLBACK_BREAKPOINT, 400));
      await MeasuredExpanded.run();

      expect(rect).toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Options" })).toBeTruthy();
      expect(screen.getByRole("grid")).toBeTruthy();
    },
    CASE_TIMEOUT_MS
  );

  it(
    "narrows the host by one pixel when the expanded lead is pressed",
    async () => {
      render(<MeasuredExpanded />);
      expect(screen.getByTestId(HOST_TEST_ID)).toHaveStyle({
        width: `${CARD_FALLBACK_BREAKPOINT}px`,
      });

      await userEvent.click(screen.getByRole("button", { name: "Alpha" }));

      expect(screen.getByTestId(HOST_TEST_ID)).toHaveStyle({
        width: `${CARD_FALLBACK_BREAKPOINT - 1}px`,
      });
    },
    CASE_TIMEOUT_MS
  );
});
