import { GRID_TABLE_SCROLL_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { resetSessionsPageTestState } from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const SCROLLBAR_CUE_CLASS = "scrollbar-overlay";

beforeEach(() => {
  resetSessionsPageTestState("organization");
});

describe("Sessions page horizontal scroll affordance (ISS-4901)", () => {
  it("puts the scroll cue on the scroll container itself", async () => {
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    const scroller = await screen.findByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID);
    expect(scroller.className).toContain("overflow-auto");
    expect(scroller.className).toContain(SCROLLBAR_CUE_CLASS);
  });
});
