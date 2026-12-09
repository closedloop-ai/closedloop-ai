import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { PendingOnboardingStep } from "@repo/api/src/types/onboarding-phase";
import {
  GETTING_STARTED_CARD_LABEL,
  GETTING_STARTED_STEP_CONTENT,
} from "@repo/app/onboarding/components/getting-started-card-shell";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { stubLocalStorage } from "../../../__tests__/local-storage-stub";
import { NavId } from "../../../navigation/route-table";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";
import {
  dashboardOnboardedStorageKey,
  writeFlag,
} from "../../dashboard/dashboard-storage-keys";
import { seedDashboardRecord } from "../../onboarding/__tests__/guest-guided-onboarding-handoff-fixtures";
import { setBlockingOnboardingModalOpen } from "../../onboarding/blocking-onboarding-modal-store";
import { Sidebar } from "../Sidebar";

const CREATE_ACCOUNT_LABEL =
  GETTING_STARTED_STEP_CONTENT[PendingOnboardingStep.CreateAccount].label;

beforeAll(() => {
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
});

beforeEach(() => {
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: {},
  });
  stubLocalStorage();
  writeFlag(dashboardOnboardedStorageKey);
  seedDashboardRecord();
  setBlockingOnboardingModalOpen(false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setBlockingOnboardingModalOpen(false);
});

function renderSidebar() {
  const memoryNav = createMemoryNavigation({ initialPath: "/sessions" });
  return render(
    <DesktopAppCoreProvider>
      <NavigationProvider adapter={memoryNav.adapter}>
        <SidebarProvider>
          <Sidebar activeNav={NavId.Sessions} />
        </SidebarProvider>
      </NavigationProvider>
    </DesktopAppCoreProvider>
  );
}

function gettingStartedModule(): HTMLElement | null {
  return screen.queryByRole("region", { name: GETTING_STARTED_CARD_LABEL });
}

describe("Getting started module vs the guided-onboarding takeover (ISS-11751)", () => {
  it("withholds the module while the takeover is open, and restores it on close", async () => {
    renderSidebar();
    await screen.findByRole("button", { name: "Open account menu" });
    expect(gettingStartedModule()).not.toBeNull();

    act(() => {
      setBlockingOnboardingModalOpen(true);
    });
    expect(gettingStartedModule()).toBeNull();

    act(() => {
      setBlockingOnboardingModalOpen(false);
    });
    expect(gettingStartedModule()).not.toBeNull();
  });

  it("withholds the module's account offer too, not just its frame", async () => {
    renderSidebar();
    const offer = await screen.findByRole("button", {
      name: CREATE_ACCOUNT_LABEL,
    });
    expect(offer.closest("section")?.getAttribute("aria-label")).toBe(
      GETTING_STARTED_CARD_LABEL
    );

    act(() => {
      setBlockingOnboardingModalOpen(true);
    });
    expect(
      screen.queryByRole("button", { name: CREATE_ACCOUNT_LABEL })
    ).toBeNull();

    act(() => {
      setBlockingOnboardingModalOpen(false);
    });
    expect(
      screen.queryByRole("button", { name: CREATE_ACCOUNT_LABEL })
    ).not.toBeNull();
  });
});
