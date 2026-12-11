import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { macStoplightClearance } from "../../../platform";
import { Topbar } from "../Topbar";

vi.mock("../../onboarding/use-guest-onboarding", () => ({
  useGuestOnboarding: () => ({ authStatus: "authenticated" }),
  canOfferAccount: () => false,
}));

const flagAdapter = createStaticFeatureFlagAdapter();
const NARROW_WINDOW_WIDTH = 700;
const WIDE_WINDOW_WIDTH = 1280;

let originalInnerWidth: PropertyDescriptor | undefined;

function setWindowWidth(width: number) {
  Object.defineProperty(globalThis.window, "innerWidth", {
    configurable: true,
    value: width,
    writable: true,
  });
}

function renderTopbar() {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  render(
    <FeatureFlagAdapterProvider adapter={flagAdapter}>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <Topbar breadcrumbs={[{ label: "Sessions" }]} />
        </SidebarProvider>
      </NavigationProvider>
    </FeatureFlagAdapterProvider>
  );
  return screen.getByRole("banner");
}

describe("ISS-14201 Topbar clears the macOS stoplights", () => {
  beforeEach(() => {
    originalInnerWidth = Object.getOwnPropertyDescriptor(
      globalThis.window,
      "innerWidth"
    );
    vi.stubGlobal("desktopApi", { platform: "darwin" });
    vi.stubGlobal(
      "matchMedia",
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalInnerWidth) {
      Object.defineProperty(
        globalThis.window,
        "innerWidth",
        originalInnerWidth
      );
    }
  });

  it("pads the header when the narrow window turns the sidebar into a sheet", () => {
    setWindowWidth(NARROW_WINDOW_WIDTH);
    const clearance = macStoplightClearance();
    if (!clearance) {
      throw new Error("Expected the macOS clearance class");
    }

    const header = renderTopbar();

    expect(header.classList.contains(clearance)).toBe(true);
    expect(
      screen.getByRole("button", { name: "Collapse sidebar" })
    ).toBeTruthy();
  });

  it("leaves the header unpadded while the expanded sidebar occupies the left edge", () => {
    setWindowWidth(WIDE_WINDOW_WIDTH);
    const clearance = macStoplightClearance();
    if (!clearance) {
      throw new Error("Expected the macOS clearance class");
    }

    const header = renderTopbar();

    expect(header.classList.contains(clearance)).toBe(false);
  });
});
