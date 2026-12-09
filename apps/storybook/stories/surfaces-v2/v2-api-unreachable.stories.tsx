import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { UnreachableApiNotice } from "@/app/(authenticated)/components/unreachable-api-notice";

const PREVIEW_HOST = "app-closedloop-ai-g7k2p9qx4-closedloop.vercel.app";
const STABLE_APP_URL = "https://app.closedloop.ai";

const meta = {
  title: "Surfaces/System States/API Unreachable",
  tags: ["stable"],
  render: (_args, { parameters }) => (
    <UnreachableApiNotice
      host={PREVIEW_HOST}
      stableAppUrl={
        (parameters.stableAppUrl as string | undefined) ?? STABLE_APP_URL
      }
    />
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("main")).toBeVisible();
    await expect(canvas.getByRole("heading", { level: 1 })).toBeInTheDocument();
    await expect(canvas.getByRole("link")).toHaveAttribute(
      "href",
      STABLE_APP_URL
    );
  },
};

export const NoStableAddress: Story = {
  parameters: { stableAppUrl: `https://${PREVIEW_HOST}` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("main")).toBeVisible();
    await expect(canvas.queryByRole("link")).toBeNull();
  },
};
