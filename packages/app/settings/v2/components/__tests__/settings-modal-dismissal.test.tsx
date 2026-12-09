import { SettingsPanelHost } from "@repo/api/src/types/settings-panel";
import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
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

const registry = createSettingsPanelRegistry([
  fixturePanel("profile"),
  fixturePanel("members"),
]);

const COLD: SettingsDismissal = { mode: SettingsDismissMode.Cold };

const OUTSIDE_BUTTON_LABEL = "Open a branch";
const SURFACE_TEST_ID = "underlying-surface";
const FILTER_LABEL = "Filter branches";
const SCROLLER_TEST_ID = "surface-scroller";
const TRIGGER_LABEL = "Open settings";

const CLOSE_SETTINGS_NAME = /^Close settings$/;
const OUTSIDE_BUTTON_NAME = new RegExp(`^${OUTSIDE_BUTTON_LABEL}$`);
const TRIGGER_NAME = new RegExp(`^${TRIGGER_LABEL}$`);

function shell(
  dismissal: SettingsDismissal,
  routeSearch: Record<string, string> = { panel: "members" }
) {
  return (
    <SettingsShell
      capabilities={grantRead("profile", "members")}
      dismissal={dismissal}
      host={SettingsPanelHost.Web}
      registry={registry}
      routeParams={parseSettingsRouteParams(routeSearch)}
    />
  );
}

let surfaceMounts = 0;

function UnderlyingSurface() {
  const [filter, setFilter] = useState("");
  useEffect(() => {
    surfaceMounts += 1;
  }, []);
  return (
    <main data-testid={SURFACE_TEST_ID}>
      <h1>Branches</h1>
      <label htmlFor="branch-filter">{FILTER_LABEL}</label>
      <input
        id="branch-filter"
        onChange={(event) => setFilter(event.target.value)}
        value={filter}
      />
      <div data-testid={SCROLLER_TEST_ID}>scrollable region</div>
      <button type="button">{OUTSIDE_BUTTON_LABEL}</button>
    </main>
  );
}

function InterceptingHost({
  nav,
  initiallyOpen = true,
}: Readonly<{ nav: MemoryNavigation; initiallyOpen?: boolean }>) {
  const [open, setOpen] = useState(initiallyOpen);
  return (
    <NavigationProvider adapter={nav.adapter}>
      <UnderlyingSurface />
      <button onClick={() => setOpen(true)} type="button">
        {TRIGGER_LABEL}
      </button>
      {open
        ? shell({
            mode: SettingsDismissMode.Overlay,
            onDismiss: () => setOpen(false),
          })
        : null}
    </NavigationProvider>
  );
}

function newNav(): MemoryNavigation {
  return createMemoryNavigation({ initialPath: "/branches", orgSlug: "acme" });
}

describe("settings modal dismissal and accessibility (ISS-8978)", () => {
  it("traps focus inside the dialog while it is open", async () => {
    const nav = newNav();
    render(<InterceptingHost nav={nav} />);

    const outside = screen.getByText(OUTSIDE_BUTTON_LABEL);
    outside.focus();

    await waitFor(() => {
      expect(
        screen.getByTestId("settings-shell").contains(document.activeElement)
      ).toBe(true);
    });
    expect(document.activeElement).not.toBe(outside);
  });

  it("restores focus to the control that opened it", async () => {
    const nav = newNav();
    const user = userEvent.setup();
    render(<InterceptingHost initiallyOpen={false} nav={nav} />);

    const trigger = screen.getByRole("button", {
      name: TRIGGER_NAME,
    });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByTestId("settings-shell")).toBeInTheDocument();
    expect(document.activeElement).not.toBe(trigger);

    await user.click(screen.getByRole("button", { name: CLOSE_SETTINGS_NAME }));

    await waitFor(
      () => {
        expect(document.activeElement).toBe(trigger);
      },
      { timeout: 3000 }
    );
  });

  it("dismisses on Escape", async () => {
    const onDismiss = vi.fn();
    const nav = newNav();
    const user = userEvent.setup();
    render(
      <NavigationProvider adapter={nav.adapter}>
        {shell({ mode: SettingsDismissMode.Overlay, onDismiss })}
      </NavigationProvider>
    );

    expect(onDismiss).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("makes the underlying surface inert while open, and reachable again after", async () => {
    const nav = newNav();
    const user = userEvent.setup();
    render(<InterceptingHost nav={nav} />);

    expect(
      screen.queryByRole("button", { name: OUTSIDE_BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(screen.getByText(OUTSIDE_BUTTON_LABEL)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: CLOSE_SETTINGS_NAME }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: OUTSIDE_BUTTON_NAME })
      ).toBeInTheDocument();
    });
  });

  it("keeps the underlying surface's state across a full open/dismiss cycle", async () => {
    surfaceMounts = 0;
    const nav = newNav();
    const user = userEvent.setup();
    render(<InterceptingHost initiallyOpen={false} nav={nav} />);

    const filter = screen.getByLabelText(FILTER_LABEL);
    await user.type(filter, "release");
    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    scroller.scrollTop = 480;

    await user.click(screen.getByRole("button", { name: TRIGGER_NAME }));
    expect(screen.getByTestId("settings-shell")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: CLOSE_SETTINGS_NAME }));
    await waitFor(() => {
      expect(screen.queryByTestId("settings-shell")).not.toBeInTheDocument();
    });

    expect(screen.getByTestId(SCROLLER_TEST_ID)).toBe(scroller);
    expect(scroller.scrollTop).toBe(480);
    expect(screen.getByLabelText(FILTER_LABEL)).toHaveValue("release");
    expect(surfaceMounts).toBe(1);
  });

  it("navigates nowhere on an overlay dismiss, so it cannot claim a restore it did not perform", async () => {
    const nav = newNav();
    const user = userEvent.setup();
    render(<InterceptingHost nav={nav} />);

    const historyBefore = [...nav.getHistory()];
    await user.click(screen.getByRole("button", { name: CLOSE_SETTINGS_NAME }));

    await waitFor(() => {
      expect(screen.queryByTestId("settings-shell")).not.toBeInTheDocument();
    });
    expect(nav.getHistory()).toEqual(historyBefore);
    expect(nav.getCurrentHref()).toBe("/branches");
  });

  it("navigates to the close route on a cold dismiss, where there is nothing to restore", async () => {
    const nav = newNav();
    const user = userEvent.setup();
    render(
      <NavigationProvider adapter={nav.adapter}>
        {shell(COLD, { panel: "members", returnTo: "/acme/branches" })}
      </NavigationProvider>
    );

    expect(
      screen.getByRole("link", { name: CLOSE_SETTINGS_NAME })
    ).toHaveAttribute("href", "/acme/branches");

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(nav.getCurrentHref()).toBe("/acme/branches");
    });
  });
});
