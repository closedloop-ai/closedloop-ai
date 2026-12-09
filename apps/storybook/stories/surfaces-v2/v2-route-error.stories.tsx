import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import AuthenticatedErrorBoundary from "@/app/(authenticated)/error";
import { liveAppShellRoutes } from "./fixtures/live-app-fixtures";
import { LivePage } from "./live-page";
import { expectActiveNavItem } from "./live-route";

const ROUTE_ERROR = new Error("Dashboard render failed");

function retryNoop() {}

const meta = {
  title: "Surfaces/System States/Route Error",
  tags: ["stable"],
  render: () => (
    <LivePage activePath="/dashboard">
      <AuthenticatedErrorBoundary error={ROUTE_ERROR} reset={retryNoop} />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: liveAppShellRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { level: 1 })
    ).toBeVisible();
    await expectActiveNavItem(canvas, "Dashboard");
  },
};
