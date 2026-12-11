import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, userEvent, within } from "storybook/test";
import { SearchSurfaceV2PageDemo } from "./search-surface-v2-page-demo";
import { SEARCH_DEMO_HITS } from "./search-surface-v2-page-demo-fixtures";

const RE_COUNT_STRIP = /results for/;
const RE_PARSER_FILTER_ERROR = /Unknown status value: huge/;

const meta = {
  component: SearchSurfaceV2PageDemo,
  decorators: [
    (Story) => (
      <NavigationProvider
        adapter={
          createMemoryNavigation({ initialPath: "/search", orgSlug: "acme" })
            .adapter
        }
      >
        <div className="p-6">
          <Story />
        </div>
      </NavigationProvider>
    ),
  ],
  parameters: { layout: "fullscreen" },
  title: "Composites v1.0/Search/Search Surface V2 Page Demo",
  tags: ["deprecated"],
} satisfies Meta<typeof SearchSurfaceV2PageDemo>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const CountStripMatchesProduction: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const strip = await canvas.findByText(RE_COUNT_STRIP, { selector: "p" });
    await expect(strip).toHaveTextContent(
      `${SEARCH_DEMO_HITS.length} results for`
    );
  },
};

export const QueryThatMatchesNothing: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByLabelText("Search query");
    await userEvent.clear(input);
    await userEvent.type(input, "zzzz{Enter}");
    await expect(
      await canvas.findByText(RE_COUNT_STRIP, { selector: "p" })
    ).toHaveTextContent('0 results for "zzzz"');
  },
};

export const MalformedFilterToken: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const input = canvas.getByLabelText("Search query");
    await userEvent.clear(input);
    await userEvent.type(input, "agent status:huge{Enter}");
    await expect(
      await canvas.findByText(RE_PARSER_FILTER_ERROR)
    ).toBeInTheDocument();
  },
};
