import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { trackWidthsPx as widthsForTemplate } from "@repo/app/test/grid-track-geometry";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { AgentsTable } from "../agents-table";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const APP_CHROME_WIDTH_PX = 272;

const VIEWPORT_WIDTHS_PX = [1280, 1440] as const;

const RETIRED_WIDTH_BUDGET_FLAG_KEY = "grid-table-width-budget";

function makeComponent(overrides: Partial<AgentComponent>): AgentComponent {
  return {
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2020-01-01T00:00:00.000Z",
    harness: Harness.Claude,
    id: "uuid-default",
    invocations: 10,
    kind: AgentComponentKind.Mcp,
    lastSeenAt: "2020-06-01T00:00:00.000Z",
    locPerDollar: 2.5,
    name: "Default Component",
    sessions: 3,
    slug: "mcp::uuid-default",
    source: "repo-a",
    sourceType: SourceType.Repo,
    trend: [],
    ...overrides,
  };
}

const ITEMS: AgentComponent[] = ["bash", "read", "edit", "grep", "write"].map(
  (name, index) =>
    makeComponent({
      id: `uuid-${name}`,
      invocations: 10 + index,
      kind: AgentComponentKind.Tool,
      locPerDollar: 2.5 + index,
      name,
      sessions: 3 + index,
      slug: `tool::${name}`,
    })
);

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

function renderTableAt(
  containerWidthPx: number,
  { seedRetiredFlag } = { seedRetiredFlag: false }
) {
  restoreContainerWidth?.();
  restoreContainerWidth = stubContainerWidthPx(containerWidthPx);
  const table = (
    <AgentsTable
      getComponentHref={(item) => `/agents/${encodeURIComponent(item.id)}`}
      items={ITEMS}
      metricMode={AgentMetricMode.LocPerDollar}
      onSort={() => {}}
      sortBy="name"
      sortDir="asc"
    />
  );
  return render(
    seedRetiredFlag ? (
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [RETIRED_WIDTH_BUDGET_FLAG_KEY],
        })}
      >
        {table}
      </FeatureFlagAdapterProvider>
    ) : (
      table
    ),
    { wrapper: AppCoreStoryProviders }
  );
}

function headerRowElement(): HTMLElement {
  const headerRow = screen.getByText("Component").closest(".grid");
  if (!(headerRow instanceof HTMLElement)) {
    throw new Error("Could not find the agents table header row");
  }
  return headerRow;
}

function renderedTableWidthPx(): number {
  return widthsForTemplate(headerRowElement().style.gridTemplateColumns).reduce(
    (total, width) => total + width,
    0
  );
}

function renderedHeaderLabels(): string[] {
  return [...headerRowElement().children]
    .map((cell) => cell.textContent?.trim() ?? "")
    .filter((label) => label.length > 0);
}

describe("Agents inventory renders every column (ISS-6245)", () => {
  it.each(VIEWPORT_WIDTHS_PX)(
    "keeps the columns the budget used to drop at a %spx viewport",
    (viewportWidthPx) => {
      renderTableAt(viewportWidthPx - APP_CHROME_WIDTH_PX);
      const labels = renderedHeaderLabels();
      expect(labels).toContain("Component");
      expect(labels).toContain("Source");
      expect(labels).toContain("Harness");
    }
  );

  it.each(VIEWPORT_WIDTHS_PX)(
    "overflows its container at a %spx viewport, so the host scrolls sideways",
    (viewportWidthPx) => {
      const containerWidthPx = viewportWidthPx - APP_CHROME_WIDTH_PX;
      renderTableAt(containerWidthPx);
      expect(renderedTableWidthPx()).toBeGreaterThan(containerWidthPx);
    }
  );

  it("ignores a stale enabled value for the retired width-budget flag", () => {
    const containerWidthPx = 1280 - APP_CHROME_WIDTH_PX;
    renderTableAt(containerWidthPx, { seedRetiredFlag: true });
    const labels = renderedHeaderLabels();
    expect(labels).toContain("Source");
    expect(labels).toContain("Harness");
    expect(renderedTableWidthPx()).toBeGreaterThan(containerWidthPx);
  });
});
