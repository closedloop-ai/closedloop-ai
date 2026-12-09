import {
  type AgentComponent,
  AgentComponentKind,
  AgentMetricMode,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY } from "../../../../shared/lib/feature-flags";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { NO_SOURCE_RECORDED_TITLE } from "../../../lib/component-meta";
import { makeComponent, makeDetail } from "../agent-component-fixtures";
import { AgentDetail } from "../agent-detail";
import { AgentsTable } from "../agents-table";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const EM_DASH = "—";
const LOCAL_GLYPH_TITLE = "Local, builder-specific";
const REPO_GLYPH_TITLE = "Checked into a repo";

const KEY_ECHO_SOURCE = "skill::python";
const HONEST_SCOPE_SOURCE = ComponentScope.User;

const WITH_PROVENANCE: AgentComponent = makeComponent({
  id: "uuid-skill-1",
  slug: "skill::python",
  name: "Python Expert Skill",
  kind: AgentComponentKind.Skill,
  sourceType: SourceType.Repo,
  source: KEY_ECHO_SOURCE,
  honestSource: {
    hasProvenance: true,
    source: HONEST_SCOPE_SOURCE,
    sourceType: SourceType.Local,
  },
});

const PLUGIN_NAME_ECHO = "code";

const WITHOUT_PROVENANCE: AgentComponent = makeComponent({
  id: "uuid-plugin-1",
  slug: "plugin::code",
  name: PLUGIN_NAME_ECHO,
  kind: AgentComponentKind.Plugin,
  sourceType: SourceType.Pack,
  source: PLUGIN_NAME_ECHO,
  honestSource: {
    hasProvenance: false,
    source: null,
    sourceType: SourceType.Local,
  },
});

const OLD_SERVER_ROWS: AgentComponent[] = [
  makeComponent({
    id: WITH_PROVENANCE.id,
    slug: WITH_PROVENANCE.slug,
    name: WITH_PROVENANCE.name,
    kind: WITH_PROVENANCE.kind,
    sourceType: SourceType.Repo,
    source: KEY_ECHO_SOURCE,
  }),
  makeComponent({
    id: WITHOUT_PROVENANCE.id,
    slug: WITHOUT_PROVENANCE.slug,
    name: WITHOUT_PROVENANCE.name,
    kind: WITHOUT_PROVENANCE.kind,
    sourceType: SourceType.Pack,
    source: PLUGIN_NAME_ECHO,
  }),
];

function renderTable({
  flagOn,
  items = [WITH_PROVENANCE, WITHOUT_PROVENANCE],
}: {
  flagOn: boolean;
  items?: AgentComponent[];
}) {
  return render(
    <AppCoreStoryProviders
      enabledFlags={flagOn ? [AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY] : []}
    >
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

function sourceCells(container: HTMLElement): HTMLElement[] {
  return [
    ...container.querySelectorAll<HTMLElement>(
      '.group.grid [data-column-id="source"]'
    ),
  ];
}

describe("Agents Source column — provenance honesty (ISS-5009)", () => {
  it("renders the real provenance and its own glyph when enabled", () => {
    const { container } = renderTable({ flagOn: true });
    const [withProvenance] = sourceCells(container);

    expect(withProvenance).toHaveTextContent(HONEST_SCOPE_SOURCE);
    expect(withProvenance).not.toHaveTextContent(KEY_ECHO_SOURCE);
    expect(
      within(withProvenance).getByTitle(LOCAL_GLYPH_TITLE)
    ).toBeInTheDocument();
    expect(
      within(withProvenance).queryByTitle(REPO_GLYPH_TITLE)
    ).not.toBeInTheDocument();
  });

  it("renders an explained em dash — not the component name — for a row with no provenance", () => {
    const { container } = renderTable({ flagOn: true });
    const [, withoutProvenance] = sourceCells(container);

    expect(withoutProvenance).toHaveTextContent(EM_DASH);
    expect(withoutProvenance).not.toHaveTextContent(PLUGIN_NAME_ECHO);
    expect(
      within(withoutProvenance).getByTitle(NO_SOURCE_RECORDED_TITLE)
    ).toBeInTheDocument();
    expect(screen.getAllByText(PLUGIN_NAME_ECHO).length).toBeGreaterThan(0);
  });

  it("renders today's echo for BOTH rows when disabled (the dark launch is a real no-op)", () => {
    const { container } = renderTable({ flagOn: false });
    const [withProvenance, withoutProvenance] = sourceCells(container);

    expect(withProvenance).toHaveTextContent(KEY_ECHO_SOURCE);
    expect(withProvenance).not.toHaveTextContent(HONEST_SCOPE_SOURCE);
    expect(
      within(withProvenance).getByTitle(REPO_GLYPH_TITLE)
    ).toBeInTheDocument();
    expect(
      within(withProvenance).queryByTitle(LOCAL_GLYPH_TITLE)
    ).not.toBeInTheDocument();

    expect(withoutProvenance).toHaveTextContent(PLUGIN_NAME_ECHO);
    expect(withoutProvenance).not.toHaveTextContent(EM_DASH);
    expect(
      within(withoutProvenance).queryByTitle(NO_SOURCE_RECORDED_TITLE)
    ).not.toBeInTheDocument();
  });

  it("renders today's output for a server that omits honestSource, even with the flag on", () => {
    const { container } = renderTable({ flagOn: true, items: OLD_SERVER_ROWS });
    const [withProvenance, withoutProvenance] = sourceCells(container);

    expect(withProvenance).toHaveTextContent(KEY_ECHO_SOURCE);
    expect(withoutProvenance).toHaveTextContent(PLUGIN_NAME_ECHO);
    expect(withoutProvenance).not.toHaveTextContent(EM_DASH);
  });
});

function detailSource(detail: ReturnType<typeof makeDetail>) {
  const source: AgentComponentsDataSource = {
    scope: "test-iss-5009-detail",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in detail tests")),
    detail: () => Promise.resolve(detail),
  };
  return source;
}

function renderDetail({
  flagOn,
  detail,
}: {
  flagOn: boolean;
  detail: ReturnType<typeof makeDetail>;
}) {
  return render(
    <AppCoreStoryProviders
      enabledFlags={flagOn ? [AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY] : []}
    >
      <AgentComponentsDataSourceProvider dataSource={detailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.slug} />
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

async function propertiesSourceValue(): Promise<HTMLElement> {
  await userEvent.click(await screen.findByRole("tab", { name: "Details" }));
  const label = await screen.findByText("Source");
  const value = label.parentElement?.children[1];
  if (!(value instanceof HTMLElement)) {
    throw new Error("Properties panel rendered no Source row value");
  }
  return value;
}

describe("Agent detail Properties Source row — provenance honesty (ISS-5009)", () => {
  it("renders an explained em dash when enabled and the producer found no provenance", async () => {
    const detail = makeDetail({
      slug: "plugin::code",
      name: PLUGIN_NAME_ECHO,
      kind: AgentComponentKind.Plugin,
      sourceType: SourceType.Pack,
      source: PLUGIN_NAME_ECHO,
      honestSource: {
        hasProvenance: false,
        source: null,
        sourceType: SourceType.Local,
      },
    });

    renderDetail({ flagOn: true, detail });

    const value = await propertiesSourceValue();
    expect(value).toHaveTextContent("None recorded");
    expect(value).not.toHaveTextContent(PLUGIN_NAME_ECHO);
    expect(
      within(value).getByTitle(NO_SOURCE_RECORDED_TITLE)
    ).toBeInTheDocument();
  });

  it("renders the real provenance when enabled and the producer found some", async () => {
    const detail = makeDetail({
      slug: "skill::python",
      source: KEY_ECHO_SOURCE,
      honestSource: {
        hasProvenance: true,
        source: HONEST_SCOPE_SOURCE,
        sourceType: SourceType.Local,
      },
    });

    renderDetail({ flagOn: true, detail });

    const value = await propertiesSourceValue();
    expect(value).toHaveTextContent(HONEST_SCOPE_SOURCE);
    expect(value).not.toHaveTextContent(KEY_ECHO_SOURCE);
  });

  it("renders today's raw source when disabled", async () => {
    const detail = makeDetail({
      slug: "plugin::code",
      name: PLUGIN_NAME_ECHO,
      kind: AgentComponentKind.Plugin,
      sourceType: SourceType.Pack,
      source: PLUGIN_NAME_ECHO,
      honestSource: {
        hasProvenance: false,
        source: null,
        sourceType: SourceType.Local,
      },
    });

    renderDetail({ flagOn: false, detail });

    const value = await propertiesSourceValue();
    await waitFor(() => expect(value).toHaveTextContent(PLUGIN_NAME_ECHO));
    expect(
      within(value).queryByTitle(NO_SOURCE_RECORDED_TITLE)
    ).not.toBeInTheDocument();
  });
});
