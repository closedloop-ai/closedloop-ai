import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY } from "@repo/api/src/types/agents-card-attribute-labels-flag";
import { LOC_PER_DOLLAR_LABEL } from "@repo/api/src/utils/loc-per-dollar";
import { GRID_EMPTY_VALUE_GLYPH } from "@repo/design-system/components/ui/grid-table-card";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentsTable } from "../agents-table";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const enabledFlags = vi.hoisted(() => new Set<string>());

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),
}));

const TOOL_KIND_TEXT = "Tool";
const CATALOG_LOC_PER_DOLLAR = 2.5;
const CATALOG_LOC_PER_DOLLAR_TEXT = "2.50";

function makeComponent(
  overrides: Partial<AgentComponent> = {}
): AgentComponent {
  return {
    id: "uuid-default",
    slug: "tool::uuid-default",
    name: "acme/refactor-agent",
    kind: AgentComponentKind.Tool,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 12,
    sessions: 3,
    versionCount: 2,
    locPerDollar: CATALOG_LOC_PER_DOLLAR,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    ...overrides,
  };
}

function renderCards(items: AgentComponent[] = [makeComponent()]) {
  return render(
    <AppCoreStoryProviders>
      <AgentsTable
        items={items}
        metricMode={AgentMetricMode.LocPerDollar}
        mode="compact"
        onSort={vi.fn()}
        sortBy="name"
        sortDir="asc"
      />
    </AppCoreStoryProviders>
  );
}

function renderGrid(items: AgentComponent[] = [makeComponent()]) {
  return render(
    <AppCoreStoryProviders>
      <AgentsTable
        items={items}
        metricMode={AgentMetricMode.LocPerDollar}
        mode="expanded"
        onSort={vi.fn()}
        sortBy="name"
        sortDir="asc"
      />
    </AppCoreStoryProviders>
  );
}

function gridColumnHeaderText(
  container: HTMLElement,
  columnId: string
): string {
  const header = container.querySelector<HTMLElement>(
    `[role="columnheader"][data-column-id="${columnId}"]`
  );
  if (!header) {
    throw new Error(`grid renders no column header for "${columnId}"`);
  }
  return header.textContent?.trim() ?? "";
}

function cardHeaderList(container: HTMLElement): HTMLElement {
  const list = container.querySelector<HTMLElement>(
    '[data-slot="card-header"] dl'
  );
  if (!list) {
    throw new Error("card header renders no definition list");
  }
  return list;
}

function headerValueFor(container: HTMLElement, term: string): HTMLElement {
  const list = cardHeaderList(container);
  const dt = within(list).getByText(term);
  const value = dt.nextElementSibling;
  if (!(value instanceof HTMLElement) || value.tagName !== "DD") {
    throw new Error(`header term "${term}" has no paired <dd>`);
  }
  return value;
}

describe("the Agents card names its header attributes (ISS-5532)", () => {
  beforeEach(() => {
    enabledFlags.clear();
    enabledFlags.add(AGENTS_CARD_ATTRIBUTE_LABELS_FLAG_KEY);
  });

  it("names Type with the same word the grid column header uses", () => {
    const grid = renderGrid();
    const typeColumnLabel = gridColumnHeaderText(grid.container, "type");
    grid.unmount();

    const { container } = renderCards();

    expect(typeColumnLabel).not.toBe("");
    expect(
      within(headerValueFor(container, typeColumnLabel)).getByText(
        TOOL_KIND_TEXT
      )
    ).toBeInTheDocument();
  });

  it("pairs the metric value with the shared LOC/$ label", () => {
    const { container } = renderCards();

    expect(
      within(headerValueFor(container, LOC_PER_DOLLAR_LABEL)).getByText(
        CATALOG_LOC_PER_DOLLAR_TEXT
      )
    ).toBeInTheDocument();
  });

  it("leaves no anonymous value in the header when the metric is unavailable", () => {
    const { container } = renderCards([makeComponent({ locPerDollar: null })]);

    const list = cardHeaderList(container);
    expect(
      within(list).queryByText(LOC_PER_DOLLAR_LABEL)
    ).not.toBeInTheDocument();
    expect(
      within(list).queryByText(GRID_EMPTY_VALUE_GLYPH)
    ).not.toBeInTheDocument();
    expect(within(list).getAllByRole("term")).toHaveLength(1);
    expect(within(list).getByText(TOOL_KIND_TEXT)).toBeInTheDocument();
  });

  it("keeps the header values unnamed when the gate is off", () => {
    enabledFlags.clear();

    const { container } = renderCards();

    expect(container.querySelector('[data-slot="card-header"] dl')).toBeNull();
    expect(screen.getByText(TOOL_KIND_TEXT)).toBeInTheDocument();
  });
});
