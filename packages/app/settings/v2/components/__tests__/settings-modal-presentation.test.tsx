import { SettingsPanelHost } from "@repo/api/src/types/settings-panel";
import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createSettingsPanelRegistry } from "../../lib/settings-panel-registry";
import {
  fixturePanel,
  grantRead,
} from "../../test-fixtures/settings-panel-fixtures";
import {
  type SettingsDismissal,
  SettingsDismissMode,
} from "../settings-dismissal";
import { SettingsShell, type SettingsShellProps } from "../settings-shell";

const OVERLAY: SettingsDismissal = {
  mode: SettingsDismissMode.Overlay,
  onDismiss: () => {},
};

const COLD: SettingsDismissal = { mode: SettingsDismissMode.Cold };

const registry = createSettingsPanelRegistry([
  fixturePanel("profile"),
  fixturePanel("members"),
]);

const UNDERLYING_SURFACE_TEST_ID = "underlying-surface";

const CLOSE_SETTINGS_NAME = /^Close settings$/;
const CORNER_CLOSE_NAME = /^Close$/;
const SETTINGS_LANDMARK_NAME = /^Settings$/;

function renderShell(overrides: Partial<SettingsShellProps> = {}) {
  const nav = createMemoryNavigation({
    initialPath: "/branches",
    orgSlug: "acme",
  });
  return render(
    <NavigationProvider adapter={nav.adapter}>
      <main data-testid={UNDERLYING_SURFACE_TEST_ID}>
        <h1>Branches</h1>
      </main>
      <SettingsShell
        capabilities={grantRead("profile", "members")}
        dismissal={COLD}
        host={SettingsPanelHost.Web}
        registry={registry}
        routeParams={parseSettingsRouteParams({ panel: "members" })}
        {...overrides}
      />
    </NavigationProvider>
  );
}

function settingsDialog(): HTMLElement {
  return screen.getByTestId("settings-shell");
}

describe("settings modal presentation (ISS-8977)", () => {
  it("presents Settings as a modal dialog over a surface that stays mounted", () => {
    const { container } = renderShell();

    const dialog = settingsDialog();
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("data-state", "open");

    expect(screen.getByTestId(UNDERLYING_SURFACE_TEST_ID)).toBeInTheDocument();

    expect(
      container.querySelector('[data-testid="settings-shell"]')
    ).toBeNull();
  });

  it("names itself with an h1 so every panel section stays at h2", () => {
    renderShell();

    const dialog = settingsDialog();
    const name = document.getElementById(
      dialog.getAttribute("aria-labelledby") ?? ""
    );

    expect(name).not.toBeNull();
    expect(name).toHaveTextContent("Settings");
    expect(name?.tagName).toBe("H1");
  });

  it("describes itself for a screen reader as well as naming itself", () => {
    renderShell();

    const description = document.getElementById(
      settingsDialog().getAttribute("aria-describedby") ?? ""
    );
    expect(description).toHaveTextContent(
      "Manage your user and organization settings."
    );
  });

  it("offers exactly one close affordance, and it is the rail's", () => {
    renderShell();

    expect(
      screen.getByRole("link", { name: CLOSE_SETTINGS_NAME })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: CORNER_CLOSE_NAME })
    ).not.toBeInTheDocument();
  });

  it("hides the close icon from the accessibility tree behind its label", () => {
    renderShell();

    const close = screen.getByRole("link", { name: CLOSE_SETTINGS_NAME });
    expect(close).toHaveAttribute("aria-label", "Close settings");
    expect(close.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the rail a labelled nav landmark of real lists, not bare divs", () => {
    renderShell();

    const nav = screen.getByRole("navigation", {
      name: SETTINGS_LANDMARK_NAME,
    });
    expect(nav).toBeInTheDocument();

    const lists = screen.getAllByRole("list");
    expect(lists.length).toBeGreaterThan(0);
    for (const list of lists) {
      const labelledBy = list.getAttribute("aria-labelledby");
      expect(labelledBy).not.toBeNull();
      expect(document.getElementById(labelledBy ?? "")).not.toBeNull();
    }
  });

  it("lets the panel column shrink instead of being pushed out by its content", () => {
    renderShell({
      registry: createSettingsPanelRegistry([
        fixturePanel("profile"),
        fixturePanel("members", {
          Panel: () => (
            <div data-testid="panel-body-members">{"x".repeat(400)}</div>
          ),
        }),
      ]),
    });

    expect(settingsDialog().className).toContain(
      "md:grid-cols-[240px_minmax(0,1fr)]"
    );
    const panelColumn = screen.getByTestId("panel-body-members").closest("div")
      ?.parentElement?.parentElement;
    expect(panelColumn?.className).toContain("min-w-0");
  });

  it("makes the panel body its own query container, on the element that caps its width", () => {
    renderShell({
      registry: createSettingsPanelRegistry([
        fixturePanel("profile"),
        fixturePanel("members", {
          Panel: () => <div data-testid="panel-body-members">Members</div>,
        }),
      ]),
    });

    const wrapper = screen.getByTestId("panel-body-members").parentElement;
    expect(wrapper?.className).toContain("@container/settings-panel");
    expect(wrapper?.className).toContain("max-w-4xl");
  });

  it("stacks the rail above the panel below md instead of holding two columns", () => {
    renderShell();

    const dialog = settingsDialog();
    expect(dialog.className).toContain("grid-cols-1");
    expect(dialog.className).toContain("md:grid-cols-[240px_minmax(0,1fr)]");

    const rail = screen
      .getByRole("navigation", { name: SETTINGS_LANDMARK_NAME })
      .closest("aside");
    expect(rail?.className).toContain("border-b");
    expect(rail?.className).toContain("md:border-r");
    expect(rail?.className).toContain("md:border-b-0");
  });

  it("presents the same modal on desktop as on web", () => {
    for (const host of [SettingsPanelHost.Web, SettingsPanelHost.Desktop]) {
      const view = renderShell({ host });
      const dialog = settingsDialog();
      expect(dialog).toHaveAttribute("role", "dialog");
      expect(dialog).toHaveAttribute("data-state", "open");
      expect(
        screen.getByRole("navigation", { name: SETTINGS_LANDMARK_NAME })
      ).toBeInTheDocument();
      view.unmount();
    }
  });

  it("has no second, page-shaped path — every dismissal mode is a dialog", () => {
    for (const dismissal of [COLD, OVERLAY]) {
      const view = renderShell({ dismissal });
      expect(settingsDialog()).toHaveAttribute("role", "dialog");
      view.unmount();
    }
  });
});
