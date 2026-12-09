import {
  DEFAULT_SETTINGS_PANEL_ID,
  SETTINGS_PANEL_IDS,
  SETTINGS_PANEL_LABEL,
  SettingsPanelHost,
  SettingsPanelId,
  SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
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
import { SettingsShell } from "../settings-shell";

const COLD: SettingsDismissal = { mode: SettingsDismissMode.Cold };

const CLOSE_SETTINGS_NAME = /^Close settings$/;

const registry = createSettingsPanelRegistry(
  SETTINGS_PANEL_IDS.map((id) => fixturePanel(id))
);

const capabilities = grantRead(...SETTINGS_PANEL_IDS);

function newNav(initialPath = "/settings"): MemoryNavigation {
  return createMemoryNavigation({ initialPath, orgSlug: "acme" });
}

function renderDeepLink(
  search: Record<string, string>,
  nav: MemoryNavigation = newNav()
) {
  return render(
    <NavigationProvider adapter={nav.adapter}>
      <SettingsShell
        capabilities={capabilities}
        dismissal={COLD}
        host={SettingsPanelHost.Web}
        registry={registry}
        routeParams={parseSettingsRouteParams(search)}
      />
    </NavigationProvider>
  );
}

describe("settings modal deep links (ISS-8979)", () => {
  it.each(SETTINGS_PANEL_IDS)(
    "opens the %s panel from its deep link, now inside the modal",
    (panelId) => {
      const view = renderDeepLink({ panel: panelId });

      expect(screen.getByTestId(`panel-body-${panelId}`)).toBeInTheDocument();
      expect(screen.getByTestId("settings-shell")).toHaveAttribute(
        "role",
        "dialog"
      );
      expect(
        screen.getByRole("link", {
          name: new RegExp(`^${SETTINGS_PANEL_LABEL[panelId]}$`),
        })
      ).toHaveAttribute("aria-current", "page");

      view.unmount();
    }
  );

  it("lands on the contract's default panel when the link names none", () => {
    renderDeepLink({});

    expect(
      screen.getByTestId(`panel-body-${DEFAULT_SETTINGS_PANEL_ID}`)
    ).toBeInTheDocument();
  });

  it("carries a secondary intent through to the panel", () => {
    const intentRegistry = createSettingsPanelRegistry([
      fixturePanel(SettingsPanelId.Members, {
        Panel: ({ intent }) => <div data-testid="members-intent">{intent}</div>,
      }),
    ]);
    render(
      <NavigationProvider adapter={newNav().adapter}>
        <SettingsShell
          capabilities={grantRead(SettingsPanelId.Members)}
          dismissal={COLD}
          host={SettingsPanelHost.Web}
          registry={intentRegistry}
          routeParams={parseSettingsRouteParams({
            intent: SettingsPanelIntent.Invite,
            panel: SettingsPanelId.Members,
          })}
        />
      </NavigationProvider>
    );

    expect(screen.getByTestId("members-intent")).toHaveTextContent(
      SettingsPanelIntent.Invite
    );
  });

  it("keeps the URL in step as the user moves between panels inside the modal", async () => {
    const nav = newNav();
    const user = userEvent.setup();
    render(
      <NavigationProvider adapter={nav.adapter}>
        <SettingsShell
          capabilities={capabilities}
          dismissal={COLD}
          host={SettingsPanelHost.Web}
          registry={registry}
          routeParams={parseSettingsRouteParams({
            panel: SettingsPanelId.Profile,
          })}
        />
      </NavigationProvider>
    );

    await user.click(
      screen.getByRole("link", {
        name: new RegExp(`^${SETTINGS_PANEL_LABEL[SettingsPanelId.Members]}$`),
      })
    );

    await waitFor(() => {
      expect(nav.getCurrentHref()).toBe("/acme/settings?panel=members");
    });
  });

  it("preserves the origin surface across an in-modal panel change", async () => {
    const nav = newNav();
    const user = userEvent.setup();
    const shellAt = (search: Record<string, string>) => (
      <NavigationProvider adapter={nav.adapter}>
        <SettingsShell
          capabilities={capabilities}
          dismissal={COLD}
          host={SettingsPanelHost.Web}
          registry={registry}
          routeParams={parseSettingsRouteParams(search)}
        />
      </NavigationProvider>
    );
    const view = render(
      shellAt({ panel: SettingsPanelId.Profile, returnTo: "/acme/branches" })
    );

    await user.click(
      screen.getByRole("link", {
        name: new RegExp(`^${SETTINGS_PANEL_LABEL[SettingsPanelId.Members]}$`),
      })
    );
    await waitFor(() => {
      expect(nav.getCurrentHref()).toContain("panel=members");
    });

    view.rerender(
      shellAt(
        Object.fromEntries(
          new URLSearchParams(nav.getCurrentHref().split("?")[1] ?? "")
        )
      )
    );
    expect(
      screen.getByRole("link", { name: CLOSE_SETTINGS_NAME })
    ).toHaveAttribute("href", "/acme/branches");
  });

  it("gives a cold deep link a defined surface to close back to", () => {
    renderDeepLink({ panel: SettingsPanelId.Members });

    expect(
      screen.getByRole("link", { name: CLOSE_SETTINGS_NAME })
    ).toHaveAttribute("href", "/acme/dashboard");
  });

  it("leaves a browser history entry on a cold dismiss and none on an overlay dismiss", async () => {
    const user = userEvent.setup();

    const coldNav = newNav();
    const coldView = renderDeepLink(
      { panel: SettingsPanelId.Members },
      coldNav
    );
    const coldBefore = coldNav.getHistory().length;
    await user.click(screen.getByRole("link", { name: CLOSE_SETTINGS_NAME }));
    await waitFor(() => {
      expect(coldNav.getHistory().length).toBe(coldBefore + 1);
    });
    coldView.unmount();

    const overlayNav = newNav("/branches");
    function OverlayHost() {
      const [open, setOpen] = useState(true);
      return (
        <NavigationProvider adapter={overlayNav.adapter}>
          {open ? (
            <SettingsShell
              capabilities={capabilities}
              dismissal={{
                mode: SettingsDismissMode.Overlay,
                onDismiss: () => setOpen(false),
              }}
              host={SettingsPanelHost.Web}
              registry={registry}
              routeParams={parseSettingsRouteParams({
                panel: SettingsPanelId.Members,
              })}
            />
          ) : null}
        </NavigationProvider>
      );
    }
    render(<OverlayHost />);
    const overlayBefore = overlayNav.getHistory().length;
    await user.click(screen.getByRole("button", { name: CLOSE_SETTINGS_NAME }));
    await waitFor(() => {
      expect(screen.queryByTestId("settings-shell")).not.toBeInTheDocument();
    });
    expect(overlayNav.getHistory().length).toBe(overlayBefore);
  });
});
