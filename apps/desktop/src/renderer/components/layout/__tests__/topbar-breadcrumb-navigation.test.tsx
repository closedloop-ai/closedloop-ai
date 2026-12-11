import { SidebarProvider } from "@closedloop-ai/design-system/components/ui/sidebar";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Topbar } from "../Topbar";

vi.mock("../../onboarding/use-guest-onboarding", () => ({
  useGuestOnboarding: () => ({ authStatus: "authenticated" }),
  canOfferAccount: () => false,
}));

const AGENTS_HREF = "/agents";
const SESSIONS_HREF = "/sessions";
const SESSIONS_NAME_RE = /sessions/i;
const flagAdapter = createStaticFeatureFlagAdapter();

describe("Topbar breadcrumb back affordance (FEA-4260)", () => {
  beforeEach(() => {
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
  });

  it("navigates to the parent list through the navigation port on click", () => {
    const memoryNav = createMemoryNavigation({
      initialPath: "/agents/skill::rtk",
    });

    render(
      <FeatureFlagAdapterProvider adapter={flagAdapter}>
        <NavigationProvider adapter={memoryNav.adapter}>
          <SidebarProvider>
            <Topbar
              breadcrumbs={[
                { href: AGENTS_HREF, label: "Agents" },
                { label: "RTK Optimizer" },
              ]}
            />
          </SidebarProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    );

    const current = screen.getByText("RTK Optimizer");
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.tagName).not.toBe("A");

    const nav = screen.getByRole("navigation", { name: "breadcrumb" });
    const parentCrumb = within(nav).getByRole("link", { name: "Agents" });
    expect(parentCrumb.tagName).toBe("A");

    fireEvent.click(parentCrumb);
    expect(memoryNav.getCurrentHref()).toBe(AGENTS_HREF);
  });

  it("does not expose the current-page crumb as a link even when its title contains a parent label", () => {
    const memoryNav = createMemoryNavigation({
      initialPath: "/sessions/fea-2939-sessions-bravo",
    });

    render(
      <FeatureFlagAdapterProvider adapter={flagAdapter}>
        <NavigationProvider adapter={memoryNav.adapter}>
          <SidebarProvider>
            <Topbar
              breadcrumbs={[
                { href: SESSIONS_HREF, label: "Sessions" },
                { label: "fea-2939 sessions bravo" },
              ]}
            />
          </SidebarProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    );

    const nav = screen.getByRole("navigation", { name: "breadcrumb" });

    const current = screen.getByText("fea-2939 sessions bravo");
    expect(current.getAttribute("aria-current")).toBe("page");
    expect(current.getAttribute("role")).not.toBe("link");

    expect(
      within(nav).getAllByRole("link", { name: SESSIONS_NAME_RE })
    ).toHaveLength(1);
    const parentCrumb = within(nav).getByRole("link", { name: "Sessions" });
    expect(parentCrumb.tagName).toBe("A");
    expect(parentCrumb.getAttribute("href")).toBe(SESSIONS_HREF);
  });
  it("renders a pending trailing crumb as a skeleton that keeps the parent a link (ISS-4839)", () => {
    const memoryNav = createMemoryNavigation({
      initialPath: "/sessions/s-1",
    });

    render(
      <FeatureFlagAdapterProvider adapter={flagAdapter}>
        <NavigationProvider adapter={memoryNav.adapter}>
          <SidebarProvider>
            <Topbar
              breadcrumbs={[
                { href: SESSIONS_HREF, label: "Sessions" },
                { label: "Loading session", pending: true },
              ]}
            />
          </SidebarProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    );

    const nav = screen.getByRole("navigation", { name: "breadcrumb" });

    const pending = within(nav).getByLabelText("Loading session");
    expect(pending.getAttribute("aria-current")).toBe("page");
    expect(within(nav).queryByText("Session")).toBeNull();

    const parentCrumb = within(nav).getByRole("link", { name: "Sessions" });
    expect(parentCrumb.tagName).toBe("A");
    expect(parentCrumb.getAttribute("href")).toBe(SESSIONS_HREF);
    expect(parentCrumb.getAttribute("aria-current")).not.toBe("page");
  });

  it.each([
    [true, "Collapse sidebar"],
    [false, "Expand sidebar"],
  ])("renders PanelLeftIcon with the sidebar open: %s", (open, name) => {
    const memoryNav = createMemoryNavigation({ initialPath: AGENTS_HREF });
    render(
      <FeatureFlagAdapterProvider adapter={flagAdapter}>
        <NavigationProvider adapter={memoryNav.adapter}>
          <SidebarProvider defaultOpen={open}>
            <Topbar breadcrumbs={[{ label: "Agents" }]} />
          </SidebarProvider>
        </NavigationProvider>
      </FeatureFlagAdapterProvider>
    );

    const icon = screen.getByRole("button", { name }).querySelector("svg");
    expect(icon?.classList.contains("lucide-panel-left")).toBe(true);
    expect(icon?.getAttribute("class")).not.toMatch(SIZE_CLASS);
  });
});

const SIZE_CLASS = /\bsize-/;
