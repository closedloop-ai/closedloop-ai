import {
  SettingsActorRole,
  SettingsActorRoleStatus,
} from "@repo/api/src/types/settings-actor-role";
import {
  SETTINGS_PANEL_LABEL,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import { projectSettingsViewModel } from "@repo/api/src/types/settings-view-model";
import { SettingsDismissMode } from "@repo/app/settings/v2/components/settings-dismissal";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DesktopSettingsV2Root } from "../desktop-settings-v2-root";

vi.mock("@repo/app/settings/v2/hooks/use-settings-view-model", () => ({
  useSettingsShellCapabilities: () => ({
    capabilities: projectSettingsViewModel({
      resolution: {
        role: SettingsActorRole.Member,
        status: SettingsActorRoleStatus.Resolved,
      },
      staleSessionRole: false,
    }).capabilities,
    retry: vi.fn(),
  }),
}));

vi.mock(
  "@repo/app/settings/v2/panels/connected-devices/connected-devices-panel",
  () => ({
    ConnectedDevicesPanel: () => (
      <div data-testid="connected-devices-body">devices</div>
    ),
  })
);

vi.mock("../panels/desktop-app-panel", () => ({
  DesktopAppPanel: () => <div data-testid="desktop-app-body">desktop app</div>,
}));

const COLD = { mode: SettingsDismissMode.Cold } as const;

function renderRoot(search: Record<string, string>): void {
  const nav = createMemoryNavigation({ initialPath: "/sessions" });
  render(
    <NavigationProvider adapter={nav.adapter}>
      <FeatureFlagAdapterProvider
        adapter={{
          useFeatureFlagEnabled: () => false,
        }}
      >
        <DesktopSettingsV2Root
          dismissal={COLD}
          routeParams={parseSettingsRouteParams(search)}
        />
      </FeatureFlagAdapterProvider>
    </NavigationProvider>
  );
}

function navLinkNames(): string[] {
  return screen
    .getAllByRole("link")
    .map((link) => link.textContent?.trim() ?? "")
    .filter((name) => name.length > 0 && !name.startsWith("Open "));
}

function panelState(): string | null {
  return (
    document
      .querySelector("[data-settings-panel-state]")
      ?.getAttribute("data-settings-panel-state") ?? null
  );
}

describe("DesktopSettingsV2Root", () => {
  it("lands a plain visit on Connected Devices, the first panel desktop offers (D8)", async () => {
    renderRoot({});

    expect(await screen.findByTestId("connected-devices-body")).toBeTruthy();
  });

  it("keeps the unavailable screen for a link that names Profile", () => {
    renderRoot({ panel: SettingsPanelId.Profile });

    expect(panelState()).toBe("unavailable");
    expect(
      screen
        .getByRole("link", { name: "Open Connected Devices" })
        .getAttribute("href")
    ).toBe("/settings?panel=connected-devices");
  });
  it("mounts Desktop App and lists it in Labs with every flag closed", async () => {
    renderRoot({ panel: SettingsPanelId.DesktopApp });

    expect(await screen.findByTestId("desktop-app-body")).toBeTruthy();
    expect(navLinkNames()).toContain(
      SETTINGS_PANEL_LABEL[SettingsPanelId.DesktopApp]
    );
  });

  it("offers the developer and governance panels, Tags included, when every key is closed", () => {
    renderRoot({ panel: SettingsPanelId.ApiKeys });

    const names = navLinkNames();
    expect(names).toContain(SETTINGS_PANEL_LABEL[SettingsPanelId.ApiKeys]);
    expect(names).toContain(SETTINGS_PANEL_LABEL[SettingsPanelId.CustomFields]);
    expect(names).toContain(SETTINGS_PANEL_LABEL[SettingsPanelId.Tags]);
    expect(panelState()).not.toBe("unavailable");
  });
});
