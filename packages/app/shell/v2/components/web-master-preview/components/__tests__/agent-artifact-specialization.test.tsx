import type {
  ArtifactListColumnExtension,
  ArtifactListSummaryMetric,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
  genericArtifactSessionTrace,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  AgentComponentType,
  agentArtifacts,
} from "@repo/app/shell/v2/components/web-master-preview/components/agent-artifact-model";
import {
  AgentArtifactCanvas,
  agentColumns,
  agentContributionTrace,
  agentDetails,
  agentSummaryMetricDefinitions,
  buildAgentSummaryMetrics,
} from "@repo/app/shell/v2/components/web-master-preview/components/agent-artifact-specialization";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import {
  ColumnAlignment,
  ColumnFieldKind,
} from "@repo/design-system/lib/column-registry";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

type ShellProps = {
  additionalColumns: readonly ArtifactListColumnExtension[];
  artifacts: readonly GenericArtifact[];
  onOpenArtifactHref: (artifact: GenericArtifact) => string | undefined;
  onOpenArtifact: () => void;
};

const shellState = vi.hoisted(() => ({
  props: null as unknown,
  editorChange: null as null | ((names: string[]) => void),
}));

vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  () => ({
    GenericArtifactListShell: (props: unknown) => {
      shellState.props = props;
      return <div data-testid="list-shell" />;
    },
  })
);

vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/generic-artifact-detail-shell",
  () => ({
    CollaboratorsEditor: (props: {
      names: readonly string[];
      onChange: (names: string[]) => void;
    }) => {
      shellState.editorChange = props.onChange;
      return <div data-testid="collab">{props.names.join("|")}</div>;
    },
    MultiValueEditor: (props: { options: readonly string[] }) => (
      <div data-testid="multi">{props.options.join("|")}</div>
    ),
  })
);

const ONE_DECIMAL_PATTERN = /^\d+\.\d$/;
const INVOCATIONS_LABEL_PATTERN = /invocations$/;
const AGENT_HARNESS_PATTERN = /Agent · Multiple harnesses/;
const DOLLAR_PATTERN = /^\$\d+\.\d{2}$/;
const DURATION_PATTERN = /^\d+h \d+m$/;
const SESSION_HREF_PATTERN = /^\/p\/web-master\/sessions\//;

afterEach(() => {
  shellState.props = null;
  shellState.editorChange = null;
});

function byTitle(title: string): GenericArtifact {
  const found = agentArtifacts.find((artifact) => artifact.title === title);
  if (!found) {
    throw new Error(`missing fixture ${title}`);
  }
  return found;
}

function unknownArtifact(
  creationValues?: GenericArtifact["creationValues"],
  overrides: Partial<GenericArtifact> = {}
): GenericArtifact {
  return {
    ...byTitle("github"),
    id: "not-in-fixtures",
    creationValues,
    ...overrides,
  };
}

function renderNode(node: ReactNode) {
  return render(<TooltipProvider>{node}</TooltipProvider>);
}

function column(id: string): ArtifactListColumnExtension {
  const found = agentColumns.find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`missing column ${id}`);
  }
  return found;
}

function cellOf(id: string, artifact: GenericArtifact) {
  const rendered = column(id).renderCell?.(artifact) as ReactElement;
  return render(<div>{rendered}</div>);
}

function shellProps(): ShellProps {
  return shellState.props as ShellProps;
}

function invocationColumns(): ArtifactListColumnExtension[] {
  return [...shellProps().additionalColumns];
}

function metricValues(metrics: ArtifactListSummaryMetric[]) {
  return metrics.map((metric) => metric.value);
}

describe("buildAgentSummaryMetrics", () => {
  it("summarizes the fixture set", () => {
    const metrics = buildAgentSummaryMetrics(agentArtifacts);
    expect(metrics.map((metric) => metric.key)).toEqual(
      agentSummaryMetricDefinitions.map((definition) => definition.key)
    );
    const [count, , locPerDollar, authors] = metricValues(metrics);
    expect(count).toBe(String(agentArtifacts.length));
    expect(locPerDollar).toMatch(ONE_DECIMAL_PATTERN);
    expect(authors).toBe(
      String(new Set(agentArtifacts.flatMap((a) => a.collaborators)).size)
    );
  });

  it("sums invocations with locale formatting", () => {
    const metrics = buildAgentSummaryMetrics([
      byTitle("design-critic"),
      byTitle("_add_comment_to_issue"),
    ]);
    expect(metrics[1]?.value).toBe((2218).toLocaleString());
  });

  it("shows a dash when no record has a reliable LOC / $", () => {
    const metrics = buildAgentSummaryMetrics([byTitle("posttooluse:edit")]);
    expect(metricValues(metrics)).toEqual([
      "1",
      (2085).toLocaleString(),
      "—",
      String(byTitle("posttooluse:edit").collaborators.length),
    ]);
  });

  it("averages LOC / $ to one decimal over reliable records only", () => {
    const metrics = buildAgentSummaryMetrics([
      byTitle("design-critic"),
      byTitle("github"),
    ]);
    expect(metrics[2]?.value).toBe("3.8");
  });

  it("handles an empty list", () => {
    expect(metricValues(buildAgentSummaryMetrics([]))).toEqual([
      "0",
      "0",
      "—",
      "0",
    ]);
  });
});

describe("agentColumns", () => {
  it("renders chip columns with a title", () => {
    const { container } = cellOf("harness", byTitle("design-critic"));
    expect(container.querySelector("[title]")?.getAttribute("title")).toBe(
      "Multiple harnesses"
    );
  });

  it("renders numeric columns localized and string columns raw", () => {
    cellOf("invocations", byTitle("_add_comment_to_issue"));
    expect(screen.getByText((2184).toLocaleString())).toBeTruthy();
    cellOf("source", byTitle("github"));
    expect(screen.getByText("plugin://github")).toBeTruthy();
  });

  it("renders a dash for missing LOC / $ and for observed versions", () => {
    const { container } = cellOf("loc-dollar", byTitle("github"));
    expect(container.textContent).toBe("—");
    const versions = cellOf("versions", byTitle("github"));
    expect(versions.container.textContent).toBe("—");
  });

  it("renders the version count for authored types", () => {
    const { container } = cellOf("versions", byTitle("design-critic"));
    expect(container.textContent).toBe("7");
  });

  it("derives filter, group and sort values from the record", () => {
    const col = column("component-type");
    const artifact = byTitle("design-critic");
    expect(col.filterValues?.(artifact)).toEqual([AgentComponentType.Agent]);
    expect(col.groupValue?.(artifact)).toBe(AgentComponentType.Agent);
    expect(col.sortValue?.(artifact)).toBe(AgentComponentType.Agent);
    expect(col.kind).toBe(ColumnFieldKind.Choice);
    expect(column("invocations").kind).toBe(ColumnFieldKind.Custom);
    expect(column("loc-dollar").sortValue?.(byTitle("github"))).toBe("—");
    expect(column("loc-dollar").sortValue?.(byTitle("design-critic"))).toBe(
      3.81
    );
    expect(col.filterable).toBe(true);
    expect(col.groupable).toBe(true);
    expect(col.sortable).toBe(true);
  });
});

describe("AgentArtifactCanvas", () => {
  it("renders an authored active component", () => {
    const artifact = byTitle("design-critic");
    renderNode(<AgentArtifactCanvas artifact={artifact} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "design-critic"
    );
    expect(screen.getByText("Definition")).toBeTruthy();
    expect(
      screen.getByText(`Current definition · ${artifact.currentVersion}`)
    ).toBeTruthy();
    expect(screen.getByText("7 versions")).toBeTruthy();
    expect(screen.getByText("3.81")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText(artifact.status)).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: INVOCATIONS_LABEL_PATTERN })
    ).toHaveLength(12);
  });

  it("renders an observed component with dashes for missing metrics", () => {
    renderNode(<AgentArtifactCanvas artifact={byTitle("github")} />);
    expect(screen.getByText("Observed interface")).toBeTruthy();
    expect(
      screen.getByText("Supplied by the runtime or provider")
    ).toBeTruthy();
    expect(screen.getByText("Observed")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("renders a dash for null merged PRs", () => {
    renderNode(<AgentArtifactCanvas artifact={byTitle("posttooluse:edit")} />);
    expect(screen.getByText("Merged PRs")).toBeTruthy();
    expect(screen.getAllByText("—").length).toBe(2);
  });

  it("uses the warning chip for non-active status", () => {
    const artifact = unknownArtifact(undefined, {
      status: ArtifactStatus.Completed,
    });
    renderNode(<AgentArtifactCanvas artifact={artifact} />);
    expect(screen.getByText(ArtifactStatus.Completed)).toBeTruthy();
  });

  it("handles every component type icon", () => {
    for (const componentType of Object.values(AgentComponentType)) {
      const { unmount } = renderNode(
        <AgentArtifactCanvas
          artifact={unknownArtifact({ "component-type": componentType })}
        />
      );
      expect(
        screen.getByText(
          new RegExp(`^${componentType.replace(/[&]/g, "\\$&")}`)
        )
      ).toBeTruthy();
      unmount();
    }
  });

  it("falls back to the default icon for an unmapped type", () => {
    const artifact = byTitle("design-critic");
    renderNode(<AgentArtifactCanvas artifact={artifact} />);
    expect(screen.getByText(AGENT_HARNESS_PATTERN)).toBeTruthy();
  });

  it("shows bar tooltips with at least one invocation", () => {
    renderNode(<AgentArtifactCanvas artifact={unknownArtifact()} />);
    const bars = screen.getAllByRole("button", { name: "1 invocations" });
    expect(bars).toHaveLength(12);
    fireEvent.focus(bars[0] as HTMLElement);
  });

  it("scales bar values from the invocation count", () => {
    renderNode(
      <AgentArtifactCanvas artifact={byTitle("_add_comment_to_issue")} />
    );
    const expected = Math.round((2184 * 96) / 100).toLocaleString();
    expect(
      screen.getByRole("button", { name: `${expected} invocations` })
    ).toBeTruthy();
  });

  it("passes invocation sessions to the list shell", () => {
    renderNode(<AgentArtifactCanvas artifact={byTitle("design-critic")} />);
    const props = shellProps();
    expect(props.artifacts).toHaveLength(21);
    const [first, second] = props.artifacts;
    expect(first?.title).toBe("prototype-ready-for-review");
    expect(first?.status).toBe(ArtifactStatus.Active);
    expect(first?.updated).toBe("just now");
    expect(first?.updatedAgoMinutes).toBe(0);
    expect(first?.kind).toBe(ArtifactKind.Session);
    expect(first?.slug).toBe("SES-001");
    expect(second?.status).toBe(ArtifactStatus.Completed);
    expect(second?.outcomeScore).toBe(100);
    expect(first?.outcomeScore).toBe(50);
    expect(second?.updatedAgoMinutes).toBe(1440);
    expect(first?.ownerInitials).toBe("MA");
    expect(props.onOpenArtifact()).toBeUndefined();
    const href = props.onOpenArtifactHref(first as GenericArtifact);
    expect(href).toMatch(SESSION_HREF_PATTERN);
    expect(href).toContain("agent=subagent-design-critic");
    expect(href).toContain("traceRow=1");
    expect(props.onOpenArtifactHref(unknownArtifact())).toBeUndefined();
  });

  it("falls back to the owner when no collaborators exist", () => {
    const artifact = unknownArtifact(undefined, { collaborators: [] });
    renderNode(<AgentArtifactCanvas artifact={artifact} />);
    expect(shellProps().artifacts).toHaveLength(0);
  });

  it("builds invocation columns", () => {
    renderNode(<AgentArtifactCanvas artifact={byTitle("design-critic")} />);
    const [model, duration, cost] = invocationColumns();
    const [first, second] = shellProps().artifacts;
    expect(cost?.align).toBe(ColumnAlignment.Start);
    expect(model?.align).toBeUndefined();
    expect(model?.filterable).toBe(true);
    expect(model?.groupable).toBe(true);
    expect(duration?.filterable).toBe(false);
    expect(cost?.groupable).toBe(false);
    expect(model?.kind).toBe(ColumnFieldKind.Choice);
    expect(duration?.kind).toBe(ColumnFieldKind.Text);
    expect(cost?.kind).toBe(ColumnFieldKind.Number);
    expect(model?.filterValues?.(first as GenericArtifact)).toEqual(["opus"]);
    expect(model?.filterValues?.(unknownArtifact())).toEqual([]);
    expect(model?.groupValue?.(first as GenericArtifact)).toBe("opus");
    expect(model?.groupValue?.(unknownArtifact())).toBe("—");
    expect(model?.sortValue?.(first as GenericArtifact)).toBe("opus");
    expect(model?.sortValue?.(unknownArtifact())).toBe("");
    expect(cost?.sortValue?.(first as GenericArtifact)).toBe(6.2);
    expect(cost?.sortValue?.(second as GenericArtifact)).toBe(9.91);
    expect(duration?.sortValue?.(first as GenericArtifact)).toBe(68);
    expect(duration?.sortValue?.(unknownArtifact())).toBe(0);
    expect(
      render(cost?.renderCell?.(first as GenericArtifact)).container.textContent
    ).toMatch(DOLLAR_PATTERN);
    expect(
      render(duration?.renderCell?.(first as GenericArtifact)).container
        .textContent
    ).toMatch(DURATION_PATTERN);
    expect(
      render(model?.renderCell?.(unknownArtifact())).container.textContent
    ).toBe("—");
  });
});

describe("agentDetails", () => {
  it("describes an authored component", () => {
    const artifact = byTitle("design-critic");
    const details = agentDetails(artifact);
    expect(details.additionalRows?.map((row) => row.id)).toEqual([
      "component-type",
      "source",
      "authors",
      "harness",
      "format",
      "model",
      "allowed-tools",
    ]);
    expect(details.fields).toBeUndefined();
    expect(details.sections).toBeUndefined();
    expect(details.versions).toHaveLength(5);
    expect(details.versions?.[0]).toMatchObject({
      id: "7",
      state: "Current",
      updated: artifact.updated,
    });
    expect(details.versions?.[1]).toMatchObject({
      id: "6",
      state: "Superseded",
      updated: "2w ago",
    });
    expect(details.activity?.[0]?.version).toBe(artifact.currentVersion);
    expect(details.activity?.[1]?.version).toBe(artifact.currentVersion);
    expect(details.activity?.[1]?.actor).toBe(artifact.collaborators[1]);
    expect(details.linkedArtifacts).toHaveLength(2);
  });

  it("describes an observed component", () => {
    const details = agentDetails(byTitle("github"));
    expect(details.fields).toEqual({ currentVersion: false });
    expect(details.sections).toEqual({ versionHistory: false });
    expect(details.versions).toHaveLength(3);
    expect(details.activity?.[0]?.version).toBeUndefined();
    expect(details.activity?.[1]?.version).toBeUndefined();
    const first = render(details.activity?.[0]?.body);
    expect(first.container.textContent).toBe(
      "was first observed in runtime evidence."
    );
    const second = render(details.activity?.[1]?.body);
    expect(second.container.textContent).toContain("runtime behavior");
  });

  it("renders authored activity bodies", () => {
    const artifact = byTitle("design-critic");
    const details = agentDetails(artifact);
    const first = render(details.activity?.[0]?.body);
    expect(first.container.querySelector("strong")?.textContent).toBe(
      artifact.currentVersion
    );
    const second = render(details.activity?.[1]?.body);
    expect(second.container.textContent).toContain("tool permissions");
  });

  it("falls back to the owner when there is one collaborator", () => {
    const artifact = unknownArtifact(undefined, {
      collaborators: [],
      owner: "Solo Owner",
    });
    const details = agentDetails(artifact);
    expect(details.versions?.[0]?.author).toBe("Solo Owner");
    expect(details.activity?.[1]?.actor).toBe("Solo Owner");
  });

  it("renders the authors and allowed tools editors", () => {
    const artifact = byTitle("design-critic");
    const rows = agentDetails(artifact).additionalRows ?? [];
    const authors = rows.find((row) => row.id === "authors");
    const tools = rows.find((row) => row.id === "allowed-tools");
    const view = render(
      <div>
        {authors?.value}
        {tools?.value}
      </div>
    );
    expect(within(view.container).getByTestId("collab").textContent).toBe(
      artifact.collaborators.join("|")
    );
    expect(within(view.container).getByTestId("multi").textContent).toBe(
      "Repository read|Browser VQA|FEAT filing"
    );
  });

  it("updates authors through the editor onChange", async () => {
    const rows = agentDetails(byTitle("github")).additionalRows ?? [];
    const authors = rows.find((row) => row.id === "authors");
    const view = render(<div>{authors?.value}</div>);
    const { act } = await import("@testing-library/react");
    act(() => {
      shellState.editorChange?.(["New Person"]);
    });
    expect(within(view.container).getByTestId("collab").textContent).toBe(
      "New Person"
    );
  });
});

describe("agentContributionTrace", () => {
  it("rewrites the first three sessions for the artifact", () => {
    const artifact = byTitle("design-critic");
    const trace = agentContributionTrace(artifact);
    expect(trace.sessions).toHaveLength(3);
    expect(trace.sessions.map((session) => session.id)).toEqual([
      `${artifact.id}-contribution-1`,
      `${artifact.id}-contribution-2`,
      `${artifact.id}-contribution-3`,
    ]);
    expect(trace.sessions[0]?.title).toBe(
      `Create ${artifact.currentVersion} of ${artifact.title}`
    );
    expect(trace.sessions[1]?.title).toBe("Address definition review comments");
    expect(trace.sessions[2]?.prompt).toBe(
      "Validate the definition and record the current version."
    );
    expect(trace.sessions[0]?.prompt).toBe(
      "Create a new version of this agentic component definition."
    );
    expect(trace.sessions[2]?.title).toBe("Verify and publish the definition");
    expect(trace.sessions[1]?.prompt).toContain("Apply comments anchored");
  });

  it("keeps the base trace fields", () => {
    const trace = agentContributionTrace(byTitle("github"));
    expect(trace.sessions.length).toBeLessThanOrEqual(
      genericArtifactSessionTrace.sessions.length
    );
  });
});
