// @vitest-environment jsdom

import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WORKSPACE_MENU_TRIGGER_LABEL,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuCapabilityStatus,
  WorkspaceMenuEntryId,
  WorkspaceMenuProjectionStatus,
  workspaceMenuCapabilityError,
} from "@repo/api/src/types/workspace-menu";
import {
  DesktopOs,
  DetectedPlatform,
} from "@repo/app/onboarding/lib/desktop-platform-availability";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  detectedOs: null as DetectedPlatform | null,
}));
vi.mock("@repo/app/onboarding/hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => mocks.detectedOs,
}));

import { WorkspaceMenuHostAdapterProvider } from "../../../../../shared/workspace-menu-host/provider";
import {
  buildDesktopWorkspaceMenuCapabilities,
  buildWebWorkspaceMenuCapabilities,
} from "../../../../../shared/workspace-menu-host/workspace-menu-capabilities";
import type { WorkspaceMenuHostAdapter } from "../../../../../shared/workspace-menu-host/workspace-menu-host-adapter";
import {
  createDesktopWorkspaceMenuHostAdapterFixture,
  createWebWorkspaceMenuHostAdapterFixture,
  READY_WORKSPACE_MENU_PROJECTION,
  WEB_WORKSPACE_MENU_DOWNLOAD_URL,
} from "../../../../../shared/workspace-menu-host/workspace-menu-host-fixtures";
import { WorkspaceMenu } from "../workspace-menu";

const WINDOWS_GAP_TEXT = "Not available for Windows yet";
const UNAVAILABLE_ROW = '[aria-disabled="true"]';
const DOWNLOAD_LABEL =
  WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop];
const SETTINGS_LABEL =
  WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings];

function renderMenu(
  detectedOs: DetectedPlatform | null,
  adapter: WorkspaceMenuHostAdapter = createWebWorkspaceMenuHostAdapterFixture()
): void {
  mocks.detectedOs = detectedOs;
  render(
    <NavigationProvider
      adapter={
        createMemoryNavigation({
          initialPath: "/dashboard",
          orgSlug: "closedloop",
        }).adapter
      }
    >
      <SidebarProvider>
        <FeatureFlagAdapterProvider
          adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
        >
          <WorkspaceMenuHostAdapterProvider adapter={adapter}>
            <WorkspaceMenu />
          </WorkspaceMenuHostAdapterProvider>
        </FeatureFlagAdapterProvider>
      </SidebarProvider>
    </NavigationProvider>
  );
  fireEvent.pointerDown(
    screen.getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL }),
    { button: 0, ctrlKey: false }
  );
  screen.getByRole("menu");
}

function downloadAnchor(): HTMLAnchorElement | null {
  return screen.queryByText(DOWNLOAD_LABEL)?.closest("a") ?? null;
}

describe("workspace menu download entry on a platform with no installer", () => {
  it("states the gap instead of linking the macOS artifact on Windows", () => {
    renderMenu(DesktopOs.Windows);

    expect(screen.getByText(WINDOWS_GAP_TEXT)).not.toBeNull();
    expect(downloadAnchor()).toBeNull();
    expect(
      document.querySelector(`a[href="${WEB_WORKSPACE_MENU_DOWNLOAD_URL}"]`)
    ).toBeNull();
  });

  it("keeps the gap sentence out of the dimmed unavailable slot", () => {
    renderMenu(DesktopOs.Windows);

    const gap = screen.getByText(WINDOWS_GAP_TEXT);
    expect(gap.closest(UNAVAILABLE_ROW)).toBeNull();
    expect(
      screen.getByText(DOWNLOAD_LABEL).closest(UNAVAILABLE_ROW)
    ).not.toBeNull();
  });

  it("leaves the unavailable row reachable and points it at the reason", () => {
    renderMenu(DesktopOs.Windows);

    const row = screen.getByText(DOWNLOAD_LABEL).closest(UNAVAILABLE_ROW);
    expect(row?.getAttribute("data-disabled")).toBeNull();
    expect(row?.className).toContain("cursor-default");
    const describedBy = row?.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(
      WINDOWS_GAP_TEXT
    );
  });

  it("keeps macOS on the installer it can run", () => {
    renderMenu(DesktopOs.Mac);

    expect(downloadAnchor()?.getAttribute("href")).toBe(
      WEB_WORKSPACE_MENU_DOWNLOAD_URL
    );
    expect(screen.queryByText(WINDOWS_GAP_TEXT)).toBeNull();
  });

  it("links Linux to the AppImage, not the release's macOS artifact (ISS-12614)", () => {
    renderMenu(DesktopOs.Linux);

    expect(downloadAnchor()?.getAttribute("href")).toBe(
      "https://github.com/closedloop-ai/closedloop-ai/releases/download/desktop-latest/Closedloop-linux-x64.AppImage"
    );
    expect(document.querySelector(UNAVAILABLE_ROW)).toBeNull();
  });
});

describe("workspace menu download entry on a non-Ready projection (ISS-11400)", () => {
  it("keeps a resolved link on a web Error projection", () => {
    renderMenu(
      DesktopOs.Mac,
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          status: WorkspaceMenuProjectionStatus.Error,
          reason: WorkspaceMenuCapabilityReason.ReadFailed,
          downloadUrl: WEB_WORKSPACE_MENU_DOWNLOAD_URL,
        }),
      })
    );

    expect(downloadAnchor()?.getAttribute("href")).toBe(
      WEB_WORKSPACE_MENU_DOWNLOAD_URL
    );
    expect(screen.getByText("Account unavailable")).not.toBeNull();
  });

  it("still says so when that same standing could not resolve one", () => {
    renderMenu(
      DesktopOs.Mac,
      createWebWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          status: WorkspaceMenuProjectionStatus.Error,
          reason: WorkspaceMenuCapabilityReason.ReadFailed,
          downloadUrl: null,
        }),
        useWorkspaceMenuCapabilities: () =>
          buildWebWorkspaceMenuCapabilities({
            download: workspaceMenuCapabilityError(
              WorkspaceMenuCapabilityReason.ReadFailed
            ),
          }),
      })
    );

    expect(downloadAnchor()).toBeNull();
    expect(screen.getByText(LOOKUP_FAILED_TEXT)).not.toBeNull();
  });
});

describe("workspace menu download entry before the platform is known", () => {
  it("offers neither the artifact nor a gap it has not measured", () => {
    renderMenu(null);

    expect(downloadAnchor()).toBeNull();
    expect(screen.queryByText(WINDOWS_GAP_TEXT)).toBeNull();
    expect(
      screen.getByText(DOWNLOAD_LABEL).closest(UNAVAILABLE_ROW)
    ).not.toBeNull();
    expect(screen.getByText(SETTINGS_LABEL)).not.toBeNull();
  });

  it("keeps the download for an agent that named no desktop OS", () => {
    renderMenu(DetectedPlatform.Unrecognized);

    expect(downloadAnchor()?.getAttribute("href")).toBe(
      WEB_WORKSPACE_MENU_DOWNLOAD_URL
    );
  });
});

describe("workspace menu download entry on the desktop host", () => {
  it("stays absent on Windows rather than stating a gap", () => {
    renderMenu(
      DesktopOs.Windows,
      createDesktopWorkspaceMenuHostAdapterFixture()
    );

    expect(screen.queryByText(WINDOWS_GAP_TEXT)).toBeNull();
    expect(downloadAnchor()).toBeNull();
    expect(screen.getByText(SETTINGS_LABEL)).not.toBeNull();
  });
});

const LOOKUP_FAILED_TEXT = "No download link is available.";

function failedLookupAdapter(): WorkspaceMenuHostAdapter {
  return createWebWorkspaceMenuHostAdapterFixture({
    useWorkspaceMenuCapabilities: () =>
      buildWebWorkspaceMenuCapabilities({
        download: workspaceMenuCapabilityError(
          WorkspaceMenuCapabilityReason.ReadFailed
        ),
      }),
    useWorkspaceMenuProjection: () => ({
      ...READY_WORKSPACE_MENU_PROJECTION,
      downloadUrl: null,
    }),
  });
}

async function arrowUntilFocused(
  menu: HTMLElement,
  target: Element
): Promise<boolean> {
  const bound = menu.querySelectorAll('[role^="menuitem"]').length + 2;
  for (let step = 0; step < bound; step += 1) {
    const from = menu.contains(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : menu;
    fireEvent.keyDown(from, { key: "ArrowDown" });
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
    if (document.activeElement === target) {
      return true;
    }
  }
  return false;
}

function unavailableRow(): HTMLElement {
  const row = screen.getByRole("menu").querySelector(UNAVAILABLE_ROW);
  if (!(row instanceof HTMLElement)) {
    throw new Error("no unavailable row is rendered in this menu");
  }
  return row;
}

describe("workspace menu download entry when the release lookup fails", () => {
  it("leaves the row reachable by keyboard and announces why", async () => {
    renderMenu(DesktopOs.Mac, failedLookupAdapter());
    const menu = screen.getByRole("menu");
    const row = unavailableRow();

    expect(await arrowUntilFocused(menu, row)).toBe(true);

    expect(row.textContent).toBe(DOWNLOAD_LABEL);
    const describedBy = row.getAttribute("aria-describedby");
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy ?? "")?.textContent).toBe(
      LOOKUP_FAILED_TEXT
    );
  });

  it("still reaches an actionable row in the same menu, link intact", async () => {
    renderMenu(DesktopOs.Mac, failedLookupAdapter());
    const menu = screen.getByRole("menu");
    const settings = screen.getByText(SETTINGS_LABEL).closest("a");
    expect(settings).not.toBeNull();

    expect(await arrowUntilFocused(menu, settings as HTMLAnchorElement)).toBe(
      true
    );
    expect(settings?.getAttribute("href")).toBeTruthy();
    expect(settings?.getAttribute("aria-disabled")).toBeNull();
  });

  it("says nothing it cannot know about the cause", () => {
    renderMenu(DesktopOs.Mac, failedLookupAdapter());

    const detail = document.getElementById(
      unavailableRow().getAttribute("aria-describedby") ?? ""
    );
    expect(detail?.textContent).toBe(LOOKUP_FAILED_TEXT);
    expect(detail?.textContent).not.toContain("reach");
    expect(detail?.textContent).not.toContain("Try again");
  });

  it("cannot reach this state on the desktop host at all", () => {
    const desktop = buildDesktopWorkspaceMenuCapabilities({ isGuest: false });
    expect(desktop[WorkspaceMenuEntryId.DownloadDesktop].status).toBe(
      WorkspaceMenuCapabilityStatus.Unavailable
    );

    renderMenu(
      DesktopOs.Mac,
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          ...READY_WORKSPACE_MENU_PROJECTION,
          downloadUrl: WEB_WORKSPACE_MENU_DOWNLOAD_URL,
        }),
      })
    );
    expect(screen.queryByText(LOOKUP_FAILED_TEXT)).toBeNull();
    expect(downloadAnchor()).toBeNull();
    expect(screen.getByText(SETTINGS_LABEL)).not.toBeNull();
  });
});

vi.mock("@repo/app/organizations/hooks/use-organizations", () => ({
  useInviteMembers: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
