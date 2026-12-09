import { OrgAdminRole } from "@repo/api/src/types/org-admin-role";
import {
  SettingsPanelId,
  SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveRedirectSearchParams } from "@/lib/app-route-redirects";
import SettingsRoutePage from "../page";
import {
  SettingsRoutePresentation,
  SettingsV2RouteKind,
  type SettingsV2RouteState,
} from "../settings-route-state";
import {
  SettingsIntegrationCallbackParam,
  SettingsTab,
} from "../settings-tabs";

const { authMock, settingsRouteRootMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  settingsRouteRootMock: vi.fn(),
}));

vi.mock("@repo/auth/server", () => ({
  auth: authMock,
}));

vi.mock("../settings-route-root", () => ({
  SettingsRouteRoot: settingsRouteRootMock,
}));

type Params = {
  tab?: string | string[];
  panel?: string | string[];
  intent?: string | string[];
  returnTo?: string | string[];
  github?: string | string[];
  google?: string | string[];
  linear?: string | string[];
};

function renderPage(params: Params, isAdmin: boolean) {
  authMock.mockResolvedValue({
    has: ({ role }: { role: string }) =>
      isAdmin && (role === "org:admin" || role === "org:owner"),
  });
  return SettingsRoutePage({ searchParams: Promise.resolve(params) });
}

describe("Settings route page — initial tab resolution", () => {
  beforeEach(() => {
    authMock.mockReset();
    settingsRouteRootMock.mockReset();
    settingsRouteRootMock.mockImplementation(
      ({
        initialTab,
        v2,
      }: {
        initialTab: string;
        v2: SettingsV2RouteState;
      }) => (
        <div
          data-initial-tab={initialTab}
          data-open-v2-route={String(v2.kind === SettingsV2RouteKind.Shell)}
          data-testid="settings-page"
          data-v2-intent={
            v2.kind === SettingsV2RouteKind.Shell ? v2.routeParams.intent : ""
          }
          data-v2-panel={
            v2.kind === SettingsV2RouteKind.Shell
              ? (v2.routeParams.panel ?? "")
              : ""
          }
          data-v2-requested-panel={
            v2.kind === SettingsV2RouteKind.Shell
              ? (v2.routeParams.requestedPanel ?? "")
              : ""
          }
          data-v2-return-to={
            v2.kind === SettingsV2RouteKind.Shell
              ? (v2.routeParams.returnTo ?? "")
              : ""
          }
        />
      )
    );
  });

  it("falls back to Profile when a stale ?tab=admin deep link is requested (FEA-3975)", async () => {
    render(await renderPage({ tab: "admin" }, true));

    expect(settingsRouteRootMock).toHaveBeenCalledWith(
      expect.objectContaining({
        initialTab: SettingsTab.Profile,
        isAdmin: true,
        presentation: SettingsRoutePresentation.Full,
      }),
      undefined
    );
    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Profile
    );
  });

  it("honors a still-valid deep link (?tab=integrations)", async () => {
    render(await renderPage({ tab: SettingsTab.Integrations }, false));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Integrations
    );
  });

  it("keeps the admin-only custom-fields tab reachable for admins", async () => {
    render(await renderPage({ tab: SettingsTab.CustomFields }, true));
    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.CustomFields
    );
  });

  it("keeps the admin-only custom-fields tab reachable for an org owner", async () => {
    authMock.mockResolvedValue({
      has: ({ role }: { role: string }) => role === OrgAdminRole.Owner,
    });

    render(
      await SettingsRoutePage({
        searchParams: Promise.resolve({ tab: SettingsTab.CustomFields }),
      })
    );

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.CustomFields
    );
  });

  it("hides the admin-only custom-fields deep link from members", async () => {
    render(await renderPage({ tab: SettingsTab.CustomFields }, false));
    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Profile
    );
  });

  it("forces the integrations tab on an OAuth callback regardless of ?tab", async () => {
    render(await renderPage({ tab: "admin", github: "connected" }, true));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Integrations
    );
  });

  it("ignores an empty callback param, which is no callback at all", async () => {
    render(
      await renderPage({ tab: SettingsTab.Organization, github: "" }, false)
    );

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Organization
    );
  });
});

describe("Settings route page — ISS-5011 /organization forward lands on its tab", () => {
  beforeEach(() => {
    authMock.mockReset();
    settingsRouteRootMock.mockReset();
    settingsRouteRootMock.mockImplementation(
      ({ initialTab }: { initialTab: string }) => (
        <div data-initial-tab={initialTab} data-testid="settings-page" />
      )
    );
  });

  it("honors the forward's tab for a plain member, not just an admin", async () => {
    const overlay = resolveRedirectSearchParams("/acme/organization", "acme");

    render(await renderPage({ tab: overlay?.set.tab }, false));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Organization
    );
  });

  it("still lets a real integration callback outrank an explicit ?tab", async () => {
    const overlay = resolveRedirectSearchParams("/acme/organization", "acme");

    render(
      await renderPage(
        {
          tab: overlay?.set.tab,
          [SettingsIntegrationCallbackParam.GitHub]: "bogus",
        },
        false
      )
    );

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Integrations
    );
    expect(overlay?.remove).toContain(SettingsIntegrationCallbackParam.GitHub);
  });
});

describe("Settings route page — ISS-8380 v2 ?panel= rollback alias", () => {
  beforeEach(() => {
    authMock.mockReset();
    settingsRouteRootMock.mockReset();
    settingsRouteRootMock.mockImplementation(
      ({ initialTab }: { initialTab: string }) => (
        <div data-initial-tab={initialTab} data-testid="settings-page" />
      )
    );
  });

  it("lands a rolled-back v2 Members bookmark on the tab that administers members", async () => {
    render(await renderPage({ panel: SettingsPanelId.Members }, false));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Organization
    );
  });

  it("lets this tree's own ?tab= outrank the successor vocabulary", async () => {
    render(
      await renderPage(
        { tab: SettingsTab.ApiKeys, panel: SettingsPanelId.Members },
        false
      )
    );

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.ApiKeys
    );
  });

  it("keeps an OAuth callback ahead of the alias", async () => {
    render(
      await renderPage(
        { panel: SettingsPanelId.ApiKeys, github: "connected" },
        false
      )
    );

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Integrations
    );
  });

  it("does not let the alias open an admin tab for a member", async () => {
    render(await renderPage({ panel: SettingsPanelId.CustomFields }, false));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Profile
    );
  });

  it("opens that same admin tab for an admin", async () => {
    render(await renderPage({ panel: SettingsPanelId.CustomFields }, true));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.CustomFields
    );
  });

  it("falls back to the default tab for an unrecognized panel", async () => {
    render(await renderPage({ panel: "not-a-panel" }, true));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Profile
    );
  });

  it("reads a repeated ?panel= at position 0, as this page reads its own ?tab=", async () => {
    render(await renderPage({ panel: ["", SettingsPanelId.Tags] }, true));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Profile
    );
  });

  it("still honours a repeated ?panel= whose first entry is the real one", async () => {
    render(await renderPage({ panel: [SettingsPanelId.Tags, ""] }, true));

    expect(screen.getByTestId("settings-page")).toHaveAttribute(
      "data-initial-tab",
      SettingsTab.Tags
    );
  });
});

describe("Settings route page — native Settings v2 panel route", () => {
  beforeEach(() => {
    authMock.mockReset();
    settingsRouteRootMock.mockReset();
    settingsRouteRootMock.mockImplementation(
      ({
        initialTab,
        v2,
      }: {
        initialTab: string;
        v2: SettingsV2RouteState;
      }) => (
        <div
          data-initial-tab={initialTab}
          data-open-v2-route={String(v2.kind === SettingsV2RouteKind.Shell)}
          data-testid="settings-page"
          data-v2-intent={
            v2.kind === SettingsV2RouteKind.Shell ? v2.routeParams.intent : ""
          }
          data-v2-panel={
            v2.kind === SettingsV2RouteKind.Shell
              ? (v2.routeParams.panel ?? "")
              : ""
          }
          data-v2-requested-panel={
            v2.kind === SettingsV2RouteKind.Shell
              ? (v2.routeParams.requestedPanel ?? "")
              : ""
          }
          data-v2-return-to={
            v2.kind === SettingsV2RouteKind.Shell
              ? (v2.routeParams.returnTo ?? "")
              : ""
          }
        />
      )
    );
  });

  it("passes the Connected Devices sync-policy deep link to the v2 route branch", async () => {
    render(
      await renderPage(
        {
          intent: SettingsPanelIntent.SyncPolicy,
          panel: SettingsPanelId.ConnectedDevices,
          returnTo: "/acme/dashboard",
        },
        false
      )
    );

    const route = screen.getByTestId("settings-page");
    expect(route).toHaveAttribute("data-open-v2-route", "true");
    expect(route).toHaveAttribute(
      "data-v2-panel",
      SettingsPanelId.ConnectedDevices
    );
    expect(route).toHaveAttribute(
      "data-v2-requested-panel",
      SettingsPanelId.ConnectedDevices
    );
    expect(route).toHaveAttribute(
      "data-v2-intent",
      SettingsPanelIntent.SyncPolicy
    );
    expect(route).toHaveAttribute("data-v2-return-to", "/acme/dashboard");
  });

  it("hands legacy tab-only visits to the v2 successor when the v2 tree is selected", async () => {
    render(await renderPage({ tab: SettingsTab.ApiKeys }, false));

    const route = screen.getByTestId("settings-page");
    expect(route).toHaveAttribute("data-open-v2-route", "true");
    expect(route).toHaveAttribute("data-v2-panel", SettingsPanelId.ApiKeys);
    expect(route).toHaveAttribute("data-v2-intent", SettingsPanelIntent.View);
  });
});
