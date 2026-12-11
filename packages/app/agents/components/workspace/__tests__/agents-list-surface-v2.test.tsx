import {
  type AgentComponent,
  AgentComponentKind,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_PAGE_SIZE } from "@repo/api/src/utils/agent-component-page-data";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { branchesRangeReadout } from "../../../../branches/lib/branches-range-readout";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "../../../../shared/lib/feature-flags";
import { EXPECTED_TYPE_TAB_SEGMENTS } from "../../../__tests__/type-tab-strip-vocabulary";
import { makeComponent } from "../agent-component-fixtures";
import {
  AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID,
  AGENTS_LIST_SURFACE_V2_TEST_ID,
  AgentsListSurfaceV2,
} from "../agents-list-surface-v2";
import { testDataSource, Wrapper } from "./agents-list-test-harness";

describe("the test ids the E2E specs pin as literals", () => {
  it("still spell what both Playwright suites hardcode", () => {
    expect(AGENTS_LIST_SURFACE_V2_TEST_ID).toBe("agents-list-surface-v2");
    expect(AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID).toBe(
      "agents-list-surface-v2-scroll"
    );
  });
});

const PAGINATION_LABEL = "pagination";
const NEXT_PAGE_LABEL = "Go to next page";
const PAGE_SIZE_LABEL = "Rows per page";
const RE_100_PER_PAGE = /^100 \/ page$/;

const ELEMENT_STUBS = {
  hasPointerCapture: () => false,
  releasePointerCapture: () => undefined,
  scrollIntoView: () => undefined,
  setPointerCapture: () => undefined,
} as const;
const originalElementDescriptors = new Map<
  string,
  PropertyDescriptor | undefined
>();
beforeAll(() => {
  for (const [name, stub] of Object.entries(ELEMENT_STUBS)) {
    originalElementDescriptors.set(
      name,
      Object.getOwnPropertyDescriptor(Element.prototype, name)
    );
    Object.defineProperty(Element.prototype, name, {
      configurable: true,
      value: stub,
      writable: true,
    });
  }
});
afterAll(() => {
  for (const [name, descriptor] of originalElementDescriptors) {
    if (descriptor) {
      Object.defineProperty(Element.prototype, name, descriptor);
    } else {
      Reflect.deleteProperty(Element.prototype, name);
    }
  }
});
const RE_LOADING = /loading components/i;
const TYPE_TAB_GROUP_LABEL = "Component type";
const RE_PAGED_ROW = /^Paged Agent /;
const RE_LOAD_FAILED = /couldn't load components/i;
const RE_NO_COMPONENTS_YET = /no components yet/i;
const POPULATION_CAPTION = "matched by the current filters";
const LOADING_CAPTION = "Loading\u2026";
const UNAVAILABLE_CAPTION = "Unavailable";
const COMPONENTS_CARD_LABEL = "Components";
const RE_PLUGINS_TAB = /^Plugins$/;

function componentsCard(): HTMLElement {
  const card = screen
    .getByText(COMPONENTS_CARD_LABEL)
    .closest("[data-slot='card']");
  if (!card) {
    throw new Error("Components summary card not found");
  }
  return card as HTMLElement;
}

const TWO_PAGES: AgentComponent[] = Array.from(
  { length: AGENT_COMPONENT_PAGE_SIZE + 1 },
  (_, index) =>
    makeComponent({
      id: `uuid-paged-${String(index)}`,
      kind: AgentComponentKind.Subagent,
      name: `Paged Agent ${String(index)}`,
      slug: `subagent::paged-${String(index)}`,
    })
);

const ONE_PLUGIN: AgentComponent[] = [
  makeComponent({
    id: "uuid-plugin-1",
    kind: AgentComponentKind.Plugin,
    name: "Installed Plugin",
    slug: "plugin::installed",
  }),
];

const componentHref = (item: AgentComponent) => `/agents/${item.slug}`;

function pagedRowNames(): (string | null)[] {
  return screen
    .getAllByRole("link", { name: RE_PAGED_ROW })
    .map((link) => link.textContent);
}

function typeTabLabels(): (string | null)[] {
  return within(screen.getByRole("radiogroup", { name: TYPE_TAB_GROUP_LABEL }))
    .getAllByRole("radio")
    .map((tab) => tab.textContent);
}

describe("AgentsListSurfaceV2 pagination ownership", () => {
  it("renders the footer for a multi-page population and pages with it", async () => {
    const user = userEvent.setup();
    render(
      <Wrapper dataSource={testDataSource(TWO_PAGES)}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-paged"
        />
      </Wrapper>
    );

    expect(
      await screen.findByRole("navigation", { name: PAGINATION_LABEL })
    ).toBeInTheDocument();
    const firstPage = pagedRowNames();
    expect(firstPage).toHaveLength(AGENT_COMPONENT_PAGE_SIZE);

    await user.click(screen.getByLabelText(NEXT_PAGE_LABEL));

    await waitFor(() =>
      expect(pagedRowNames()).toHaveLength(
        TWO_PAGES.length - AGENT_COMPONENT_PAGE_SIZE
      )
    );
    const secondPage = pagedRowNames();
    expect(secondPage.filter((name) => firstPage.includes(name))).toStrictEqual(
      []
    );
  });

  it("renders the shared footer, with its range and page size, on a single page", async () => {
    render(
      <Wrapper dataSource={testDataSource(ONE_PLUGIN)}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-single"
        />
      </Wrapper>
    );

    await screen.findByText("Installed Plugin");
    expect(
      screen.getByRole("navigation", { name: PAGINATION_LABEL })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: PAGE_SIZE_LABEL })
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      branchesRangeReadout({ from: 1, to: 1 }, 1) ?? ""
    );
  });

  it("reads a larger page from the shared rows-per-page select", async () => {
    const user = userEvent.setup();
    render(
      <Wrapper dataSource={testDataSource(TWO_PAGES)}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-page-size"
        />
      </Wrapper>
    );

    await screen.findByRole("navigation", { name: PAGINATION_LABEL });
    expect(pagedRowNames()).toHaveLength(AGENT_COMPONENT_PAGE_SIZE);

    await user.click(screen.getByRole("combobox", { name: PAGE_SIZE_LABEL }));
    await user.click(
      await screen.findByRole("option", { name: RE_100_PER_PAGE })
    );

    await waitFor(() => expect(pagedRowNames()).toHaveLength(TWO_PAGES.length));
  });

  it("renders no footer for a read that has not resolved", () => {
    render(
      <Wrapper
        dataSource={{
          detail: () => new Promise(() => undefined),
          honorsDateWindow: false,
          list: () => new Promise(() => undefined),
          scope: "test",
        }}
      >
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-loading"
        />
      </Wrapper>
    );

    expect(screen.getByText(RE_LOADING)).toBeInTheDocument();
    expect(
      screen.queryByRole("navigation", { name: PAGINATION_LABEL })
    ).not.toBeInTheDocument();
    expect(componentsCard()).toHaveTextContent(LOADING_CAPTION);
    expect(componentsCard()).not.toHaveTextContent(POPULATION_CAPTION);
  });
});

describe("AgentsListSurfaceV2 summary strip, failed read and its control", () => {
  it.each([false, true])(
    "keeps summary cards outside the row scroller with honesty flag %s",
    async (honestyEnabled) => {
      render(
        <Wrapper
          dataSource={testDataSource(ONE_PLUGIN)}
          enabledFlags={
            honestyEnabled ? [AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY] : []
          }
        >
          <AgentsListSurfaceV2
            getComponentHref={componentHref}
            persistKey={`agents:test-pinned-strip-${honestyEnabled}`}
          />
        </Wrapper>
      );

      const row = await screen.findByText("Installed Plugin");
      const surface = screen.getByTestId(AGENTS_LIST_SURFACE_V2_TEST_ID);
      const scroller = screen.getByTestId(
        AGENTS_LIST_SURFACE_V2_SCROLL_TEST_ID
      );
      expect(surface).toContainElement(componentsCard());
      expect(scroller).toContainElement(row);
      expect(scroller).not.toContainElement(componentsCard());
    }
  );

  it("announces the failure as a live region and shows no empty copy", async () => {
    render(
      <Wrapper
        dataSource={{
          detail: () => Promise.reject(new Error("detail unused")),
          honorsDateWindow: false,
          list: () => Promise.reject(new Error("inventory read rejected")),
          scope: "test",
        }}
      >
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-error"
        />
      </Wrapper>
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(RE_LOAD_FAILED);
    expect(screen.queryByText(RE_NO_COMPONENTS_YET)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_LOADING)).not.toBeInTheDocument();
    expect(componentsCard()).toHaveTextContent(UNAVAILABLE_CAPTION);
    expect(componentsCard()).not.toHaveTextContent(POPULATION_CAPTION);
  });

  it("prints the measured count once the read settles", async () => {
    render(
      <Wrapper dataSource={testDataSource()}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-settled-strip"
        />
      </Wrapper>
    );

    await waitFor(() =>
      expect(componentsCard()).toHaveTextContent(POPULATION_CAPTION)
    );
    expect(componentsCard()).not.toHaveTextContent(LOADING_CAPTION);
    expect(componentsCard()).not.toHaveTextContent(UNAVAILABLE_CAPTION);
  });
});

describe("AgentsListSurfaceV2 type-tab vocabulary", () => {
  it("renders exactly the segments the hand-written oracle pins", async () => {
    render(
      <Wrapper dataSource={testDataSource(ONE_PLUGIN)}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-tabs"
        />
      </Wrapper>
    );

    await screen.findByText("Installed Plugin");
    expect(typeTabLabels()).toStrictEqual(
      EXPECTED_TYPE_TAB_SEGMENTS.map((segment) => segment.label)
    );
  });
});

describe("AgentsListSurfaceV2 honest Plugins empty state", () => {
  it("AC-1 renders the installed inventory without a description", async () => {
    const user = userEvent.setup();
    render(
      <Wrapper dataSource={testDataSource([])}>
        <AgentsListSurfaceV2
          getComponentHref={componentHref}
          persistKey="agents:test-empty-plugins"
        />
      </Wrapper>
    );

    await user.click(screen.getByRole("radio", { name: RE_PLUGINS_TAB }));

    const title = await screen.findByText("No plugins installed.");
    const emptyState = title.closest('[data-slot="empty-state"]');
    expect(emptyState).toBeInTheDocument();
    expect(
      emptyState?.querySelector('[data-slot="empty-description"]')
    ).toBeNull();
  });
});
