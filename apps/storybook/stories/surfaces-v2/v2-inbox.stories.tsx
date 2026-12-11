import { INBOX_V2_SURFACE_TEST_ID } from "@repo/app/inbox/components/first-party/inbox-v2-surface";
import { INBOX_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import InboxPage from "@/app/(authenticated)/[orgSlug]/inbox/page";
import { inboxApiRoutes, inboxRowsFixture } from "./fixtures/inbox-fixtures";
import { LivePage } from "./live-page";

const meta = {
  title: "Surfaces/Labs/Inbox",
  tags: ["preview"],
  render: () => (
    <LivePage activePath="/inbox">
      <InboxPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: {
      apiRoutes: inboxApiRoutes({ kind: "ready", rows: inboxRowsFixture() }),
      enabledFlags: [INBOX_NAV_FEATURE_FLAG_KEY],
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { level: 1 })
    ).toBeInTheDocument();
    await expect(
      await canvas.findByTestId(INBOX_V2_SURFACE_TEST_ID)
    ).toBeInTheDocument();
    await expect(
      await canvas.findByRole("link", { name: "Inbox" })
    ).toHaveAttribute("data-active", "true");
  },
};

export const Loading: Story = {
  parameters: {
    appCore: { apiRoutes: inboxApiRoutes({ kind: "pending" }) },
  },
};

export const Empty: Story = {
  parameters: {
    appCore: { apiRoutes: inboxApiRoutes({ kind: "ready", rows: [] }) },
  },
};

export const Unavailable: Story = {
  parameters: {
    appCore: { apiRoutes: inboxApiRoutes({ kind: "unavailable" }) },
  },
};

export const NothingUnread: Story = {
  parameters: {
    appCore: {
      apiRoutes: inboxApiRoutes({
        kind: "ready",
        rows: inboxRowsFixture(true),
      }),
    },
  },
};

export const ActorTreatment: Story = {};
