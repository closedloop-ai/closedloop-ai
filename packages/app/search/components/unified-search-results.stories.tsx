import { DocumentType } from "@repo/api/src/types/document";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import type { Meta, StoryObj } from "@storybook/react";
import { fn } from "storybook/test";
import type { OfferedSearchHit } from "../lib/search-display";
import { UnifiedSearchResults } from "./unified-search-results";

const results: OfferedSearchHit[] = [
  {
    entityType: SearchEntityType.Document,
    entityId: "doc-1",
    entitySubtype: DocumentType.Prd,
    slug: "unified-search",
    title: "Unified search across artifacts",
    snippet: "one ranked list for <b>search</b> across documents",
    rank: 0.92,
    updatedAt: new Date("2026-08-04T09:12:00.000Z"),
    deepLink: "/documents/doc-1",
  },
  {
    entityType: SearchEntityType.Document,
    entityId: "doc-2",
    entitySubtype: DocumentType.Feature,
    slug: "iss-4665-filter-error-state",
    title: "Filter error state reports a stale count",
    snippet: "the strip reported a count for a query that never ran",
    rank: 0.71,
    updatedAt: new Date("2026-08-02T16:40:00.000Z"),
    deepLink: "/documents/doc-2",
  },
];

const meta = {
  title: "Composites v1.0/Search/Unified Search Results",
  component: UnifiedSearchResults,
  tags: ["deprecated", "autodocs"],
  parameters: { layout: "padded" },
  args: {
    results,
    isLoading: false,
    isError: false,
    activeTypes: [],
    onToggleType: fn(),
    onRetry: fn(),
  },
} satisfies Meta<typeof UnifiedSearchResults>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const WithoutTypeFacets: Story = {
  args: { hideTypeFacets: true },
};

export const Loading: Story = {
  args: { results: [], isLoading: true },
};

export const Empty: Story = {
  args: { results: [] },
};

export const LoadError: Story = {
  args: { results: [], isError: true },
};

export const FilterError: Story = {
  args: {
    results: [],
    isError: true,
    filterErrorMessage: "Unknown priority value: huge",
  },
};

export const FilterErrorWithHeldHits: Story = {
  args: {
    isError: true,
    filterErrorMessage: "Unknown priority value: huge",
  },
};
