import { WORKSPACE_MENU_INVITE_ENTRY_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  WorkspaceMenuProjectionStatus,
} from "@repo/api/src/types/workspace-menu";
import {
  DesktopOs,
  describeDesktopInstallerGap,
} from "@repo/app/onboarding/lib/desktop-platform-availability";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/design-system/components/ui/dropdown-menu";
import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { FeatureFlagAdapterProvider } from "../../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../../shared/feature-flags/static-feature-flag-adapter";
import { WorkspaceMenuHostAdapterProvider } from "../../../../shared/workspace-menu-host/provider";
import type { WorkspaceMenuHostAdapter } from "../../../../shared/workspace-menu-host/workspace-menu-host-adapter";
import {
  createDesktopGuestWorkspaceMenuHostAdapterFixture,
  createDesktopWorkspaceMenuHostAdapterFixture,
  createWebWorkspaceMenuHostAdapterFixture,
} from "../../../../shared/workspace-menu-host/workspace-menu-host-fixtures";
import { WorkspaceMenu } from "./workspace-menu";
import {
  DOWNLOAD_LOOKUP_FAILED_DETAIL,
  DownloadDesktopUnavailable,
} from "./workspace-menu-download-item";

function withHost(adapter: WorkspaceMenuHostAdapter, children: ReactNode) {
  return (
    <NavigationProvider
      adapter={
        createMemoryNavigation({
          initialPath: "/dashboard",
          orgSlug: "closedloop",
        }).adapter
      }
    >
      <SidebarProvider>
        <WorkspaceMenuHostAdapterProvider adapter={adapter}>
          <div className="w-72 p-4">{children}</div>
        </WorkspaceMenuHostAdapterProvider>
      </SidebarProvider>
    </NavigationProvider>
  );
}

const meta = {
  title: "Composites v1.0/Settings/Workspace Menu",
  component: WorkspaceMenu,
  tags: ["deprecated", "autodocs"],
} satisfies Meta<typeof WorkspaceMenu>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Web: Story = {
  render: () =>
    withHost(createWebWorkspaceMenuHostAdapterFixture(), <WorkspaceMenu />),
};

export const Desktop: Story = {
  render: () =>
    withHost(createDesktopWorkspaceMenuHostAdapterFixture(), <WorkspaceMenu />),
};

export const DesktopGuest: Story = {
  render: () =>
    withHost(
      createDesktopGuestWorkspaceMenuHostAdapterFixture(),
      <WorkspaceMenu />
    ),
};

export const DesktopInviteEntry: Story = {
  render: () =>
    withHost(
      createDesktopWorkspaceMenuHostAdapterFixture(),
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        <WorkspaceMenu />
      </FeatureFlagAdapterProvider>
    ),
};

export const Pending: Story = {
  render: () =>
    withHost(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          status: WorkspaceMenuProjectionStatus.Pending,
          downloadUrl: null,
        }),
      }),
      <WorkspaceMenu />
    ),
};

export const ErrorWithDestinations: Story = {
  render: () =>
    withHost(
      createDesktopWorkspaceMenuHostAdapterFixture({
        useWorkspaceMenuProjection: () => ({
          status: WorkspaceMenuProjectionStatus.Error,
          reason: WorkspaceMenuCapabilityReason.ReadFailed,
          downloadUrl: null,
        }),
      }),
      <WorkspaceMenu />
    ),
};

function withOpenMenu(children: ReactNode) {
  return (
    <div className="p-4">
      <DropdownMenu open>
        <DropdownMenuTrigger asChild>
          <button type="button">Closedloop</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-72 rounded-xl p-1.5 shadow-xl"
        >
          <DropdownMenuItem className="py-2.5">
            {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.Settings]}
          </DropdownMenuItem>
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export const DownloadUnavailableOnWindows: Story = {
  render: () =>
    withOpenMenu(
      <DownloadDesktopUnavailable
        detail={describeDesktopInstallerGap(DesktopOs.Windows).headline}
      />
    ),
};

export const DownloadPlatformNotYetKnown: Story = {
  render: () => withOpenMenu(<DownloadDesktopUnavailable detail={null} />),
};

export const DownloadLookupFailed: Story = {
  render: () =>
    withOpenMenu(
      <DownloadDesktopUnavailable detail={DOWNLOAD_LOOKUP_FAILED_DETAIL} />
    ),
};
