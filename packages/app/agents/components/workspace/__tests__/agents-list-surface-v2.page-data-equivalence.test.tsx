import {
  AGENT_COMPONENT_INVENTORY_CAP,
  type AgentComponent,
  AgentComponentKind,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { reduceAgentComponentPageData } from "@repo/api/src/utils/agent-component-page-data";
import { makeComponent } from "@repo/app/agents/components/workspace/agent-component-fixtures";
import {
  AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY,
  AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { LIST_TOOLBAR_FILTER_LABEL } from "../../../../shared/components/list-toolbar-copy";
import { openFilterFields } from "../../../../shared/test-fixtures/toolbar-popover";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { TestAgentsList, Wrapper } from "./agents-list-test-harness";

const RE_LAST_60_DAYS = /last 60 days/i;
const RE_CORPUS_ROW = /^Component \d{5}$/;
const RE_CORPUS_ROW_IN_TEXT = /Component \d{5}/;

const SOURCES = ["repo-alpha", "repo-beta", "pack-gamma"] as const;
const COLLABORATORS = ["Ada", "Grace", "Linus"] as const;

const IDLE_COLLABORATOR = "Zoe";
const IDLE_SOURCE = "repo-zeta";
const IDLE_ROW_INTERVAL = 101;
const HARNESSES: readonly Harness[] = [
  Harness.Claude,
  Harness.Codex,
  Harness.Opencode,
  Harness.Both,
];
const KINDS: readonly AgentComponentKind[] = [
  AgentComponentKind.Subagent,
  AgentComponentKind.Command,
  AgentComponentKind.Skill,
  AgentComponentKind.Plugin,
  AgentComponentKind.Mcp,
  AgentComponentKind.Tool,
  AgentComponentKind.Hook,
  AgentComponentKind.Config,
];

const CORPUS_SIZE = AGENT_COMPONENT_INVENTORY_CAP + 203;

const DAY_MS = 86_400_000;
const IN_WINDOW_INVOKED_AT = new Date(Date.now() - 10 * DAY_MS).toISOString();
const PRIOR_WINDOW_INVOKED_AT = new Date(
  Date.now() - 75 * DAY_MS
).toISOString();

function corpusRow(index: number): AgentComponent {
  const kind = KINDS[index % KINDS.length];
  const idleInWindow = index % IDLE_ROW_INTERVAL === 0;
  const source = idleInWindow ? IDLE_SOURCE : SOURCES[index % SOURCES.length];
  const isPlugin = kind === AgentComponentKind.Plugin;
  const honestVariant = index % 3;
  return makeComponent({
    id: `component-${index}`,
    slug: `${kind}::component-${index}`,
    name: `Component ${String(index).padStart(5, "0")}`,
    kind,
    sourceType: SourceType.Repo,
    source,
    ...(honestVariant === 1
      ? {
          honestSource: {
            hasProvenance: true,
            source: `honest-${source}`,
            sourceType: SourceType.Repo,
          },
        }
      : {}),
    ...(honestVariant === 2
      ? {
          honestSource: {
            hasProvenance: false,
            source: null,
            sourceType: SourceType.Local,
          },
        }
      : {}),
    harness: HARNESSES[index % HARNESSES.length],
    invocations: (index % 17) * 3,
    sessions: index % 7,
    locPerDollar: index % 3 === 0 ? null : (index % 23) / 4,
    collaborators: [
      idleInWindow
        ? IDLE_COLLABORATOR
        : COLLABORATORS[index % COLLABORATORS.length],
    ],
    ...(isPlugin || index % 5 === 0 ? { packIds: [`pack-${index % 11}`] } : {}),
    lastInvokedAt: idleInWindow
      ? PRIOR_WINDOW_INVOKED_AT
      : IN_WINDOW_INVOKED_AT,
  });
}

const CORPUS: AgentComponent[] = Array.from(
  { length: CORPUS_SIZE },
  (_unused, index) => corpusRow(index)
);

function readPopulation(filters: {
  limit?: number;
  startDate?: string;
  endDate?: string;
}): AgentComponent[] {
  const start = filters.startDate ? Date.parse(filters.startDate) : undefined;
  const end = filters.endDate ? Date.parse(filters.endDate) : undefined;
  const windowed = CORPUS.filter((row) => {
    if (start === undefined && end === undefined) {
      return true;
    }
    const invokedAt = row.lastInvokedAt ? Date.parse(row.lastInvokedAt) : null;
    if (invokedAt === null) {
      return false;
    }
    if (start !== undefined && invokedAt < start) {
      return false;
    }
    return !(end !== undefined && invokedAt > end);
  });
  return windowed.slice(0, filters.limit ?? windowed.length);
}

type ReadCounts = { list: number; pageData: number };

function legacyDataSource(counts: ReadCounts): AgentComponentsDataSource {
  return {
    scope: WINDOWED_SCOPE,
    honorsDateWindow: true,
    list: (filters) => {
      counts.list += 1;
      const items = readPopulation(filters);
      return Promise.resolve({ items, total: items.length });
    },
    detail: () => Promise.reject(new Error("detail unused in list tests")),
  };
}

function boundedDataSource(counts: ReadCounts): AgentComponentsDataSource {
  const source = legacyDataSource(counts);
  return {
    ...source,
    pageData: (request) => {
      counts.pageData += 1;
      const current = readPopulation({
        limit: AGENT_COMPONENT_INVENTORY_CAP,
        ...(request.startDate ? { startDate: request.startDate } : {}),
      });
      const universe = request.startDate
        ? readPopulation({ limit: AGENT_COMPONENT_INVENTORY_CAP })
        : current;
      const previous =
        request.prevStart && request.prevEnd
          ? readPopulation({
              limit: AGENT_COMPONENT_INVENTORY_CAP,
              startDate: request.prevStart,
              endDate: request.prevEnd,
            })
          : undefined;
      return Promise.resolve(
        reduceAgentComponentPageData(
          { current, universe, ...(previous ? { previous } : {}) },
          request
        )
      );
    },
  };
}

const WINDOWED_SCOPE = "agent-components:http";

const NUMBER_GATES = [AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY];

type Capture = {
  firstPage: string;
  secondPage: string;
  authorsMenu: string;
  reads: ReadCounts;
};

function renderList(options: {
  flagOn: boolean;
  dataSource: AgentComponentsDataSource;
  persistKey: string;
}) {
  return render(
    <Wrapper
      dataSource={options.dataSource}
      enabledFlags={
        options.flagOn
          ? [...NUMBER_GATES, AGENTS_BOUNDED_PAGE_DATA_FEATURE_FLAG_KEY]
          : NUMBER_GATES
      }
    >
      <TestAgentsList persistKey={options.persistKey} />
    </Wrapper>
  );
}

async function renderAndCapture(bounded: boolean): Promise<Capture> {
  const user = userEvent.setup();
  const reads: ReadCounts = { list: 0, pageData: 0 };
  const { container } = renderList({
    flagOn: bounded,
    dataSource: bounded ? boundedDataSource(reads) : legacyDataSource(reads),
    persistKey: `agents:equivalence:${bounded}`,
  });

  await screen.findAllByText(RE_CORPUS_ROW, undefined, { timeout: 30_000 });
  await user.click(screen.getByRole("radio", { name: RE_LAST_60_DAYS }));
  await waitFor(
    () =>
      expect(
        screen.getByRole("radio", { name: RE_LAST_60_DAYS })
      ).toBeChecked(),
    { timeout: 30_000 }
  );
  await waitFor(() => expect(container.textContent).toContain("Component"), {
    timeout: 30_000,
  });
  const firstPage = textOf(container);

  await user.click(screen.getByLabelText("Go to next page"));
  await waitFor(() => expect(textOf(container)).not.toBe(firstPage), {
    timeout: 30_000,
  });
  const secondPage = textOf(container);

  await openFilterFields(user, LIST_TOOLBAR_FILTER_LABEL);
  await user.click(await screen.findByRole("menuitem", { name: "Authors" }));
  const authorsMenu = document.body.textContent ?? "";

  return { firstPage, secondPage, authorsMenu, reads };
}

function textOf(container: HTMLElement): string {
  return container.textContent ?? "";
}

afterEach(() => {
  cleanup();
});

describe("AgentsListSurfaceV2 bounded page-data equivalence (ISS-6822)", () => {
  it("renders identically on the bounded read and the three-read path, over a corpus that crosses the 5,000-row cap", async () => {
    const legacy = await renderAndCapture(false);
    cleanup();
    const bounded = await renderAndCapture(true);

    expect(legacy.firstPage).toMatch(RE_CORPUS_ROW_IN_TEXT);
    expect(legacy.firstPage).not.toContain("Loading components");
    expect(legacy.secondPage).not.toBe(legacy.firstPage);
    expect(legacy.authorsMenu).toContain(IDLE_COLLABORATOR);
    expect(legacy.reads.pageData).toBe(0);
    expect(legacy.reads.list).toBeGreaterThan(0);
    expect(bounded.reads.pageData).toBeGreaterThan(0);
    expect(bounded.reads.list).toBe(0);

    expect(bounded.firstPage).toBe(legacy.firstPage);
    expect(bounded.secondPage).toBe(legacy.secondPage);
    expect(bounded.authorsMenu).toBe(legacy.authorsMenu);
  }, 300_000);

  it("keeps reading the inventory when the flag is on but the source cannot serve a bounded page", async () => {
    const reads: ReadCounts = { list: 0, pageData: 0 };
    const { container } = renderList({
      flagOn: true,
      dataSource: legacyDataSource(reads),
      persistKey: "agents:equivalence:no-page-data",
    });

    const rows = await screen.findAllByText(RE_CORPUS_ROW, undefined, {
      timeout: 30_000,
    });

    expect(rows.length).toBeGreaterThan(0);
    expect(reads.list).toBeGreaterThan(0);
    expect(textOf(container)).not.toContain("Loading components");
    expect(textOf(container)).not.toContain("No components");
  }, 120_000);
});
