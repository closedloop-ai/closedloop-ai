import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { FeatureFlagAdapterProvider } from "../../provider";
import { createStaticFeatureFlagAdapter } from "../../static-feature-flag-adapter";
import {
  DEV_MODE_CUSTOMER_VIEW_SCOPE_NOTE,
  DEV_MODE_STORAGE_KEY,
} from "../dev-mode-contract";
import { DevModeEligibility, DevModeProvider } from "../dev-mode-provider";
import { DevModeSidebarItem } from "../dev-mode-sidebar-item";

const DEV_MODE_SWITCH_NAME = "Dev mode";

afterEach(() => {
  cleanup();
  localStorage.removeItem(DEV_MODE_STORAGE_KEY);
});

describe("DevModeSidebarItem (ISS-9891)", () => {
  it("renders as an operable switch for an eligible viewer once the rollout flag is on", () => {
    renderSidebarItem({ isEligible: true, rolloutEnabled: true });

    expect(
      screen.getByRole("switch", { name: DEV_MODE_SWITCH_NAME })
    ).toHaveAttribute("aria-checked", "true");
  });

  it("renders nothing for an eligible viewer while the rollout flag is off", () => {
    renderSidebarItem({ isEligible: true, rolloutEnabled: false });

    expect(
      screen.queryByRole("switch", { name: DEV_MODE_SWITCH_NAME })
    ).toBeNull();
  });

  it("renders nothing for a CUSTOMER even with the rollout flag fully on", () => {
    renderSidebarItem({ isEligible: false, rolloutEnabled: true });

    expect(
      screen.queryByRole("switch", { name: DEV_MODE_SWITCH_NAME })
    ).toBeNull();
  });

  it("leaves dev mode when toggled, and persists that", async () => {
    renderSidebarItem({ isEligible: true, rolloutEnabled: true });

    await userEvent.click(
      screen.getByRole("switch", { name: DEV_MODE_SWITCH_NAME })
    );

    expect(
      screen.getByRole("switch", { name: DEV_MODE_SWITCH_NAME })
    ).toHaveAttribute("aria-checked", "false");
    expect(localStorage.getItem(DEV_MODE_STORAGE_KEY)).toBe("false");
  });

  it("announces the customer-view scope note as the switch's description", () => {
    renderSidebarItem({ isEligible: true, rolloutEnabled: true });

    const noteId = screen
      .getByRole("switch", { name: DEV_MODE_SWITCH_NAME })
      .getAttribute("aria-describedby");
    expect(noteId).toBeTruthy();
    expect(document.getElementById(noteId ?? "")).toHaveTextContent(
      DEV_MODE_CUSTOMER_VIEW_SCOPE_NOTE
    );
  });
});

function renderSidebarItem({
  isEligible,
  rolloutEnabled,
}: {
  isEligible: boolean;
  rolloutEnabled: boolean;
}) {
  const adapter = createStaticFeatureFlagAdapter({
    enabledFlags: rolloutEnabled ? [DEV_MODE_FLAG_KEY] : [],
  });

  return render(
    <FeatureFlagAdapterProvider adapter={adapter}>
      <DevModeProvider
        eligibility={eligibilityOf(isEligible)}
        isRolledOut={rolloutEnabled}
      >
        <DevModeSidebarItem />
      </DevModeProvider>
    </FeatureFlagAdapterProvider>
  );
}

function eligibilityOf(isEligible: boolean) {
  return isEligible
    ? DevModeEligibility.Eligible
    : DevModeEligibility.Ineligible;
}
