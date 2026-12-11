import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import {
  SESSIONS_HISTORY_LIST_TEST_ID,
  SessionsListSurfaceV2,
} from "../sessions-list-surface-v2";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const ROW = createSessionTableRowFixture({
  id: "session-scroll-region",
  name: "agent/scroll-region",
});

describe("SessionsListSurfaceV2 scroll region (ISS-11329)", () => {
  it("puts the list scroller in the tab order just before its contents", async () => {
    render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
      >
        <SessionsListSurfaceV2 rows={[ROW]} usage={undefined} />
      </FeatureFlagAdapterProvider>
    );

    const region = screen.getByRole("region", { name: "Sessions" });
    expect(
      within(region).getByTestId(SESSIONS_HISTORY_LIST_TEST_ID)
    ).toBeInTheDocument();
    const firstInside = region.querySelector<HTMLElement>(TABBABLE);
    if (!firstInside) {
      throw new Error("The Sessions region contains no tab stop to start from");
    }
    firstInside.focus();
    await userEvent.setup().tab({ shift: true });
    expect(region).toHaveFocus();
  });
});

const TABBABLE =
  "a[href]:not([tabindex='-1']), button:not([disabled]):not([tabindex='-1']), [tabindex]:not([tabindex='-1'])";
