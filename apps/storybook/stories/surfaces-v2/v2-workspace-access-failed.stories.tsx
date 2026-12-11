import { AuthErrorCode } from "@repo/api/src/types/auth-error";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  clearAuthRejection,
  publishAuthRejectionIfAuthError,
} from "@repo/app/shared/query/auth-rejection-store";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useEffect, useState } from "react";
import { expect, within } from "storybook/test";
import DashboardPage from "@/app/(authenticated)/[orgSlug]/dashboard/page";
import { WorkspaceAuthGuard } from "@/app/(authenticated)/components/workspace-auth-guard";
import { dashboardApiRoutes } from "./fixtures/dashboard-fixtures";
import { LivePage } from "./live-page";
import { expectActiveNavItem } from "./live-route";

function meRejected(status: number): FixtureRoute {
  return { method: "GET", path: "/me", respond: () => null, status };
}

function withLatchedRejection(error: ApiError): Decorator {
  function LatchedRejection({ children }: { children: ReactNode }) {
    useState(() => {
      clearAuthRejection();
      publishAuthRejectionIfAuthError(error);
      return null;
    });
    useEffect(() => clearAuthRejection, []);
    return <>{children}</>;
  }
  return (Story) => (
    <LatchedRejection>
      <Story />
    </LatchedRejection>
  );
}

const meta = {
  title: "Surfaces/System States/Workspace Access Failed",
  tags: ["stable"],
  render: () => (
    <LivePage activePath="/dashboard">
      <WorkspaceAuthGuard>
        <DashboardPage />
      </WorkspaceAuthGuard>
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: [meRejected(401), ...dashboardApiRoutes] },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("alert")).toBeVisible();
    await expectActiveNavItem(canvas, "Dashboard");
  },
};

export const IdentityForbidden: Story = {
  parameters: {
    appCore: { apiRoutes: [meRejected(403), ...dashboardApiRoutes] },
  },
};

export const OrganizationUnconfirmed: Story = {
  decorators: [
    withLatchedRejection(
      new ApiError("Forbidden", 403, { code: AuthErrorCode.OrgForbidden })
    ),
  ],
  parameters: { appCore: { apiRoutes: dashboardApiRoutes } },
};

export const OrganizationUnverifiable: Story = {
  decorators: [
    withLatchedRejection(
      new ApiError("Service unavailable", 503, {
        code: AuthErrorCode.OrgUnverifiable,
      })
    ),
  ],
  parameters: { appCore: { apiRoutes: dashboardApiRoutes } },
};
