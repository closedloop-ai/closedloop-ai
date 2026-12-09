import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import { DISPLAYED_SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createFoldedUsageSessionFixture } from "@repo/app/agents/components/detail/session-metric-population-fixture";
import { SessionShellDetails } from "@repo/app/agents/components/detail/session-shell-details";
import { SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags";
import { DesktopFeatureFlagProvider } from "../../../feature-flags/desktop-feature-flag-provider";

const session = createFoldedUsageSessionFixture();
let originalDesktopApiDescriptor: PropertyDescriptor | undefined;

describe("ISS-7737 population disclosure through both shells' flag adapters", () => {
  beforeEach(() => {
    originalDesktopApiDescriptor = Object.getOwnPropertyDescriptor(
      window,
      "desktopApi"
    );
  });
  afterEach(() => {
    if (originalDesktopApiDescriptor) {
      Object.defineProperty(window, "desktopApi", originalDesktopApiDescriptor);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
    vi.restoreAllMocks();
  });

  it("states the same populations from the Desktop assignment and web flag", async () => {
    const web = render(
      <AppCoreStoryProviders
        enabledFlags={[SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY]}
      >
        <SessionShellDetails
          displayedStatus={DISPLAYED_SESSION_STATUS.INACTIVE}
          session={session}
        />
      </AppCoreStoryProviders>
    );
    const webSentences = announcementsIn(web.container);
    expect(webSentences).toHaveLength(6);
    web.unmount();

    installDesktopApi([
      DESKTOP_SESSION_METRIC_POPULATION_DISCLOSURE_FEATURE_FLAG_KEY,
    ]);
    const desktop = renderDesktop();
    await waitFor(() =>
      expect(announcementsIn(desktop.container)).toEqual(webSentences)
    );
  });

  it("states no population on either surface without an assignment", async () => {
    installDesktopApi([]);
    const desktop = renderDesktop();
    await waitFor(() =>
      expect(window.desktopApi.getE2eSeededFeatureFlags).toHaveBeenCalled()
    );
    const desktopSentences = announcementsIn(desktop.container);
    desktop.unmount();

    const web = render(
      <AppCoreStoryProviders enabledFlags={[]}>
        <SessionShellDetails
          displayedStatus={DISPLAYED_SESSION_STATUS.INACTIVE}
          session={session}
        />
      </AppCoreStoryProviders>
    );
    expect(announcementsIn(web.container)).toEqual(desktopSentences);
    expect(desktopSentences).toEqual([]);
  });
});

function renderDesktop() {
  return render(
    <AppCoreStoryProviders>
      <DesktopFeatureFlagProvider>
        <SessionShellDetails
          displayedStatus={DISPLAYED_SESSION_STATUS.INACTIVE}
          session={session}
        />
      </DesktopFeatureFlagProvider>
    </AppCoreStoryProviders>
  );
}

function announcementsIn(container: HTMLElement): string[] {
  return [...container.querySelectorAll("[data-details-field] .text-xs")]
    .map((node) => node.textContent ?? "")
    .filter(
      (text) => text.includes("round-trips") || text.includes("Turns counts")
    );
}

function installDesktopApi(enabledKeys: readonly string[]) {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {
      getE2eSeededFeatureFlags: vi.fn(() =>
        Promise.resolve({
          userId: "e2e-harness",
          resolved: true,
          flags: Object.fromEntries(enabledKeys.map((key) => [key, true])),
        } satisfies DesktopFeatureFlagAssignment)
      ),
    },
  });
}
