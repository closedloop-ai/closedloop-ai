import { LABS_NAV_SECTION_FEATURE_FLAG_KEY } from "@repo/api/src/__tests__/support/retired-feature-flag-keys";

import { HELP_COMPLETE_SURFACE_FLAG_KEY } from "@repo/api/src/types/help-complete-surface-flag";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import HelpPage from "@/app/(authenticated)/[orgSlug]/help/page";
import {
  type DocsHelpCorpus,
  DocsHelpFetch,
  docsNavFixture,
} from "./fixtures/help-fixtures";
import { liveAppShellRoutes } from "./fixtures/live-app-fixtures";
import { LivePage } from "./live-page";

const READY: DocsHelpCorpus = { nav: "ok" };

const FIRST_PAGE = docsNavFixture[0]?.pages[0];
const SECOND_PAGE = docsNavFixture[0]?.pages[1];

const meta = {
  title: "Surfaces/Other Pages/Help",
  tags: ["stable"],
  render: (_args, { parameters }) => (
    <DocsHelpFetch
      corpus={(parameters.docsHelp as DocsHelpCorpus | undefined) ?? READY}
    >
      <LivePage activePath="/help">
        <HelpPage />
      </LivePage>
    </DocsHelpFetch>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: {
      apiRoutes: liveAppShellRoutes,
      enabledFlags: [HELP_COMPLETE_SURFACE_FLAG_KEY],
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("main")).toBeVisible();
    await expect(
      (await canvas.findAllByText(FIRST_PAGE?.title ?? "")).length
    ).toBeGreaterThan(0);
  },
};

export const Loading: Story = {
  parameters: { docsHelp: { nav: "pending" } },
};

export const NotFound: Story = {
  parameters: { docsHelp: { nav: "ok", page: "missing" } },
};

export const Unavailable: Story = {
  parameters: { docsHelp: { nav: "failed" } },
};

export const NotDeployed: Story = {
  parameters: { docsHelp: { nav: "not-deployed" } },
};

export const PageLoading: Story = {
  parameters: { docsHelp: { nav: "ok", page: "pending" } },
};

export const PageUnavailable: Story = {
  parameters: { docsHelp: { nav: "ok", page: "failed" } },
};

export const OtherPage: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: SECOND_PAGE?.title })
    );
  },
};

async function search(canvasElement: HTMLElement) {
  const main = within(await within(canvasElement).findByRole("main"));
  await userEvent.type(await main.findByRole("searchbox"), "session");
}

export const SearchResults: Story = {
  play: async ({ canvasElement }) => search(canvasElement),
};

export const SearchPending: Story = {
  parameters: { docsHelp: { nav: "ok", search: "pending" } },
  play: async ({ canvasElement }) => search(canvasElement),
};

export const SearchNoResults: Story = {
  parameters: { docsHelp: { nav: "ok", search: [] } },
  play: async ({ canvasElement }) => search(canvasElement),
};

export const SearchUnavailable: Story = {
  parameters: { docsHelp: { nav: "ok", search: "failed" } },
  play: async ({ canvasElement }) => search(canvasElement),
};
