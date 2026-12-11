import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { MY_ARTIFACTS_NAV_FLAG_KEY } from "@repo/api/src/types/my-artifacts-nav-flag";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { ArtifactFlag } from "../../lib/artifact-flags";
import { MY_ARTIFACTS_NAV_LABEL } from "../../lib/my-artifacts-nav";
import {
  ISSUES_NAV_TITLE,
  MOBILE_NAV_MAX_DESTINATIONS,
  MOBILE_NAV_PHONE_DESTINATION_PATHS,
} from "../../lib/primary-nav-destinations";
import { MobileBottomNav } from "../mobile-bottom-nav";

const ORG = "org-test";

const AGENTS_LINK_NAME = "Agents";
const PHONE_LINK_NAMES = [
  "Dashboard",
  "Sessions",
  "Branches",
  AGENTS_LINK_NAME,
];

const ALWAYS_ON_PHONE_LINK_NAMES = ["Dashboard", "Sessions", "Branches"];

const withAgents = (...flags: readonly string[]) => [
  AGENTS_NAV_FLAG_KEY,
  ...flags,
];

beforeEach(() => {
  globalThis.window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof globalThis.window.matchMedia;
});

function renderNav({
  initialPath = "/",
  enabledFlags = [],
}: {
  initialPath?: string;
  enabledFlags?: readonly string[];
} = {}) {
  const memory = createMemoryNavigation({ orgSlug: ORG, initialPath });
  const flagAdapter = createStaticFeatureFlagAdapter({ enabledFlags });

  const wrapper = (children: ReactNode) => (
    <NavigationProvider adapter={memory.adapter}>
      <FeatureFlagAdapterProvider adapter={flagAdapter}>
        <SidebarProvider>{children}</SidebarProvider>
      </FeatureFlagAdapterProvider>
    </NavigationProvider>
  );

  return { memory, ...render(wrapper(<MobileBottomNav />)) };
}

describe("MobileBottomNav", () => {
  it("renders exactly the named phone destination set plus a menu affordance", () => {
    renderNav({ enabledFlags: withAgents() });

    const nav = screen.getByRole("navigation", { name: "Primary" });
    for (const name of PHONE_LINK_NAMES) {
      expect(within(nav).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(nav).getAllByRole("link")).toHaveLength(
      MOBILE_NAV_MAX_DESTINATIONS
    );
    expect(
      within(nav).getByRole("button", { name: "Menu" })
    ).toBeInTheDocument();
  });

  it("keeps the phone set fixed regardless of artifact flags (bot review #3789)", () => {
    const off = renderNav({ enabledFlags: withAgents() });
    const offNav = within(off.getByRole("navigation", { name: "Primary" }));
    const offLinks = offNav
      .getAllByRole("link")
      .map((link) => link.textContent);
    off.unmount();

    const on = renderNav({
      enabledFlags: withAgents(ArtifactFlag.Branches),
    });
    const onNav = within(on.getByRole("navigation", { name: "Primary" }));
    const onLinks = onNav.getAllByRole("link").map((link) => link.textContent);

    expect(onLinks).toEqual(offLinks);
    expect(
      onNav.queryByRole("link", { name: ISSUES_NAV_TITLE })
    ).not.toBeInTheDocument();
    for (const name of PHONE_LINK_NAMES) {
      expect(onNav.getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("puts both surfaces FEA-4155 unblanks (Sessions, Branches) on the bar", () => {
    renderNav();

    const nav = within(screen.getByRole("navigation", { name: "Primary" }));
    expect(nav.getByRole("link", { name: "Sessions" })).toHaveAttribute(
      "href",
      `/${ORG}/sessions`
    );
    expect(nav.getByRole("link", { name: "Branches" })).toHaveAttribute(
      "href",
      `/${ORG}/branches`
    );
  });

  it("org-scopes the destination hrefs through the navigation port", () => {
    renderNav({ enabledFlags: withAgents() });

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(
      within(nav).getByRole("link", { name: "Dashboard" })
    ).toHaveAttribute("href", `/${ORG}/dashboard`);
    expect(
      within(nav).getByRole("link", { name: AGENTS_LINK_NAME })
    ).toHaveAttribute("href", `/${ORG}/agents`);
  });

  it("never surfaces a non-phone destination inline, even with every artifact flag on", () => {
    renderNav({
      enabledFlags: withAgents(
        ArtifactFlag.Branches,
        MY_ARTIFACTS_NAV_FLAG_KEY
      ),
    });

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link")).toHaveLength(
      MOBILE_NAV_MAX_DESTINATIONS
    );
    for (const name of [
      "Documents",
      "Issues",
      MY_ARTIFACTS_NAV_LABEL,
      "Inbox",
    ]) {
      expect(within(nav).queryByRole("link", { name })).not.toBeInTheDocument();
    }
  });

  it("caps inline destinations at the phone-set size", () => {
    expect(MOBILE_NAV_PHONE_DESTINATION_PATHS).toHaveLength(
      MOBILE_NAV_MAX_DESTINATIONS
    );

    renderNav({ enabledFlags: withAgents() });

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getAllByRole("link")).toHaveLength(
      MOBILE_NAV_MAX_DESTINATIONS
    );
    expect(
      within(nav).getByRole("button", { name: "Menu" })
    ).toBeInTheDocument();
  });

  it("drops to three slots with the Agents gate off, promoting nothing (ISS-5041)", () => {
    renderNav();

    const nav = within(screen.getByRole("navigation", { name: "Primary" }));
    expect(
      nav.queryByRole("link", { name: AGENTS_LINK_NAME })
    ).not.toBeInTheDocument();
    for (const name of ALWAYS_ON_PHONE_LINK_NAMES) {
      expect(nav.getByRole("link", { name })).toBeInTheDocument();
    }
    expect(nav.getAllByRole("link")).toHaveLength(
      ALWAYS_ON_PHONE_LINK_NAMES.length
    );
    expect(nav.getByRole("button", { name: "Menu" })).toBeInTheDocument();
  });

  it("marks the destination that matches the current route as current", () => {
    renderNav({ initialPath: `/${ORG}/sessions` });

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Sessions" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(
      within(nav).getByRole("link", { name: "Dashboard" })
    ).not.toHaveAttribute("aria-current");
  });

  it("keeps a destination current on a descendant route", () => {
    renderNav({ initialPath: `/${ORG}/branches/some-branch-id` });

    const nav = screen.getByRole("navigation", { name: "Primary" });
    expect(within(nav).getByRole("link", { name: "Branches" })).toHaveAttribute(
      "aria-current",
      "page"
    );
  });
});
