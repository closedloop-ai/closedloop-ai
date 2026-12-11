import { PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { SearchResults } from "@/app/(authenticated)/[orgSlug]/search/components/search-results";
import { Header } from "@/app/(authenticated)/components/header";
import {
  SEARCH_QUERY,
  searchApiRoutes,
  searchHitsFixture,
  searchResponse,
} from "./fixtures/search-fixtures";
import { LivePage } from "./live-page";
import { LiveRoute } from "./live-route";

function searchPage(query: string) {
  return (
    <LiveRoute path={`/search?q=${encodeURIComponent(query)}`}>
      <LivePage activePath="/search">
        <Header breadcrumbs={[{ label: "Search" }]} suppressPageHeading />
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4 pt-0">
          <SearchResults />
        </div>
      </LivePage>
    </LiveRoute>
  );
}

function withSearch(route: Omit<FixtureRoute, "method" | "path">) {
  return {
    appCore: {
      apiRoutes: [
        { method: "GET", path: "/search", ...route },
        ...searchApiRoutes,
      ],
    },
  };
}

const meta = {
  title: "Surfaces/Labs/Search",
  tags: ["preview"],
  render: () => searchPage(SEARCH_QUERY),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: searchApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole("main")).toBeVisible();
    await expect(
      await canvas.findByText(searchHitsFixture[0]?.title ?? "")
    ).toBeVisible();
  },
};

export const Loading: Story = {
  parameters: withSearch({ respond: () => new Promise(() => undefined) }),
};

export const NoMatches: Story = {
  parameters: withSearch({ respond: () => searchResponse([]) }),
};

export const Unavailable: Story = {
  parameters: withSearch({ respond: () => null, status: 500 }),
};

export const RejectedQuery: Story = {
  render: () => searchPage("t"),
};

export const PortableSurface: Story = {
  parameters: {
    appCore: {
      apiRoutes: searchApiRoutes,
      enabledFlags: [PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY],
    },
  },
};
