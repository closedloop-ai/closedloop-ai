import {
  type AgentComponentDetail,
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { kindMeta } from "@repo/app/agents/lib/component-meta";
import { ApiError } from "@repo/app/shared/api/api-error";
import {
  DETAILS_TAB_AGENT_DETAILS_TITLE,
  DetailsTabGroupId,
  detailsTabGroupSelector,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { useNavigation } from "@repo/navigation/use-navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { ApiAdapterProvider } from "../../../../shared/api/provider";
import { AuthAdapterProvider } from "../../../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../../../shared/auth/static-auth-adapter";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import type { AgentComponentsDataSource } from "../../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../../data-source/provider";
import { agentComponentKeys } from "../../../hooks/use-agent-components";
import { agentDetailSource, makeDetail } from "../agent-component-fixtures";
import { AgentDetail } from "../agent-detail";

function notFoundSource(): AgentComponentsDataSource {
  return {
    scope: "test-not-found",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused")),
    detail: () => Promise.reject(new ApiError("Not Found", 404)),
  };
}

function providerErrorSource(): AgentComponentsDataSource {
  return {
    scope: "test-provider-error",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused")),
    detail: () => Promise.reject(new ApiError("Service Unavailable", 503)),
  };
}

function pendingSource(): AgentComponentsDataSource {
  return {
    scope: "test-pending",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused")),
    detail: () => new Promise<AgentComponentDetail>(() => undefined),
  };
}

function Wrapper({
  children,
  dataSource,
}: {
  children: ReactNode;
  dataSource: AgentComponentsDataSource;
}) {
  return (
    <AppCoreStoryProviders>
      <AgentComponentsDataSourceProvider dataSource={dataSource}>
        {children}
      </AgentComponentsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

const RE_MACHINE_ROOTED_PATH = /(^|\s)(\/Users\/|\/home\/|~\/|[A-Za-z]:\\)/;
const RE_PROMPT_TEXT = /You are an expert orchestrator agent/;
const RE_NO_CONTENT = /no definition captured/i;
const RE_REVISION_NAMED_EMPTY =
  /current · #aaaaaaa has no captured definition/i;
const RE_GENERIC_EMPTY = /we haven't captured this component's definition yet/i;
const RE_NOT_FOUND = /component not found/i;
const RE_UNAVAILABLE = /component unavailable/i;
const RE_BACK_TO_AGENTS = /back to agents/i;
const SKELETON_SELECTOR = "[data-slot='skeleton']";
const RE_ALLOWED_TOOLS = /allowed tools/i;
const RE_ORCHESTRATES = /orchestrates/i;
const RE_MAX_CONCURRENCY = /max concurrency/i;
const RE_SERVER_URL = /server url/i;

describe("AgentDetail", () => {
  it("renders the Details group with key fields", async () => {
    const detail = makeDetail();

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await userEvent.click(await screen.findByRole("tab", { name: "Details" }));
    expect(
      await screen.findByRole("heading", {
        name: DETAILS_TAB_AGENT_DETAILS_TITLE,
      })
    ).toBeInTheDocument();

    const group = document.querySelector<HTMLElement>(
      detailsTabGroupSelector(DetailsTabGroupId.AgentDetails)
    );
    if (!group) {
      throw new Error("the Details group did not render");
    }
    expect(
      within(group).getByText(kindMeta(detail.kind).label)
    ).toBeInTheDocument();
  });

  it("renders per-kind definition properties when present", async () => {
    const detail = makeDetail({
      properties: {
        path: ".claude/agents/orchestrator.md",
        format: "md",
        model: "opus",
        allowedTools: ["Read", "Bash"],
        maxConcurrency: 4,
        orchestrates: ["visual-qa-agent"],
        server: {
          url: "https://api.example/mcp",
          auth: "OAuth",
          health: "Connected",
        },
      },
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await userEvent.click(await screen.findByRole("tab", { name: "Details" }));
    expect(
      await screen.findByRole("heading", {
        name: DETAILS_TAB_AGENT_DETAILS_TITLE,
      })
    ).toBeInTheDocument();
    expect(screen.getByText("opus")).toBeInTheDocument();
    expect(screen.getByText(RE_ALLOWED_TOOLS)).toBeInTheDocument();
    expect(screen.getByText("Read")).toBeInTheDocument();
    expect(screen.getByText("Bash")).toBeInTheDocument();
    expect(screen.getByText(RE_MAX_CONCURRENCY)).toBeInTheDocument();
    expect(screen.getByText(RE_ORCHESTRATES)).toBeInTheDocument();
    expect(screen.getByText("visual-qa-agent")).toBeInTheDocument();
    expect(screen.getByText(RE_SERVER_URL)).toBeInTheDocument();
    expect(screen.getByText("https://api.example/mcp")).toBeInTheDocument();
  });

  it("omits per-kind property rows a sparse definition lacks", async () => {
    const detail = makeDetail({
      properties: { path: "/agents/x.md", format: "md" },
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await userEvent.click(await screen.findByRole("tab", { name: "Details" }));
    expect(
      await screen.findByRole("heading", {
        name: DETAILS_TAB_AGENT_DETAILS_TITLE,
      })
    ).toBeInTheDocument();
    expect(screen.queryByText(RE_ALLOWED_TOOLS)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_SERVER_URL)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_MAX_CONCURRENCY)).not.toBeInTheDocument();

    expect(screen.getByText("acme/repo")).toBeInTheDocument();
    const claudeLabels = screen.getAllByText("Claude");
    expect(claudeLabels).toHaveLength(1);
  });

  it("surfaces the harness in the header eyebrow next to the kind", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Command,
      harness: Harness.Both,
      name: "Deep Review",
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    const title = await screen.findByText("Deep Review", { selector: "p" });
    const eyebrow = title.parentElement?.previousElementSibling;
    expect(eyebrow?.textContent).toContain("Command");
    expect(eyebrow?.textContent).toContain("Multiple harnesses");
  });

  it("falls back to the raw harness value for a prototype-key-named harness", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Command,
      harness: "constructor" as Harness,
      name: "Odd Harness",
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    const title = await screen.findByText("Odd Harness", { selector: "p" });
    const eyebrow = title.parentElement?.previousElementSibling;
    expect(eyebrow?.textContent).toContain("Command");
    expect(eyebrow?.textContent).toContain("constructor");
  });

  it("renders the Sessions, Branches, and Evidence tabs", async () => {
    const detail = makeDetail();

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("tab", { name: "Artifact" });

    const invocations = screen.getByRole("tablist", { name: "Invocations" });
    for (const name of ["Sessions", "Branches", "Evidence"]) {
      expect(
        within(invocations).getByRole("tab", { name })
      ).toBeInTheDocument();
    }
  });

  it("renders the Definition panel for Subagent kind (has invocation signal)", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Subagent,
      prompt:
        "You are an expert orchestrator agent. Coordinate work efficiently.",
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(screen.getByText(RE_PROMPT_TEXT)).toBeInTheDocument();
  });

  it("shows a version selector and the current revision when history exists", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Skill,
      prompt: "Current revision text.",
      versions: [
        {
          hash: "aaaaaaa0000",
          source: "",
          format: "md",
          createdAt: "2026-06-01T00:00:00.000Z",
          isCurrent: true,
          content: "Current revision text.",
        },
        {
          hash: "bbbbbbb1111",
          source: "",
          format: "md",
          createdAt: "2026-05-01T00:00:00.000Z",
          isCurrent: false,
          content: "Older revision text.",
        },
      ],
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(screen.getByText("Current revision text.")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("renders no version selector for a single-revision component", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Skill,
      prompt: "Only revision.",
      versions: [
        {
          hash: "aaaaaaa0000",
          source: "",
          format: "md",
          createdAt: "2026-06-01T00:00:00.000Z",
          isCurrent: true,
          content: "Only revision.",
        },
      ],
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("shows an honest Definition empty state when a Command kind has no captured body", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Command,
      prompt: null,
      versions: [],
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(screen.getByText(RE_NO_CONTENT)).toBeInTheDocument();
  });

  it("shows the Definition empty state when the current revision has no body", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Skill,
      prompt: null,
      versions: [
        {
          hash: "aaaaaaa0000",
          source: "",
          format: "md",
          createdAt: "2026-06-01T00:00:00.000Z",
          isCurrent: true,
          content: "",
        },
      ],
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(screen.getByText(RE_NO_CONTENT)).toBeInTheDocument();
  });

  it("names the selected revision in the empty state when history exists", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Skill,
      prompt: null,
      versions: [
        {
          hash: "aaaaaaa0000",
          source: "",
          format: "md",
          createdAt: "2026-06-01T00:00:00.000Z",
          isCurrent: true,
          content: "",
        },
        {
          hash: "bbbbbbb1111",
          source: "",
          format: "md",
          createdAt: "2026-05-01T00:00:00.000Z",
          isCurrent: false,
          content: "Older revision text.",
        },
      ],
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByText(RE_REVISION_NAMED_EMPTY)
    ).toBeInTheDocument();
    expect(screen.queryByText(RE_GENERIC_EMPTY)).not.toBeInTheDocument();
  });

  it("does NOT render the Definition panel for Config kind", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Config,
      prompt: null,
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("tab", { name: "Artifact" });

    expect(
      screen.queryByRole("heading", { name: "Definition" })
    ).not.toBeInTheDocument();
  });

  it("does NOT render the Definition panel for Hook kind", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Hook,
      prompt: null,
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("tab", { name: "Artifact" });
    expect(
      screen.queryByRole("heading", { name: "Definition" })
    ).not.toBeInTheDocument();
  });

  it("renders metric cards grid", async () => {
    const detail = makeDetail();

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("tab", { name: "Artifact" });

    const sessionsElements = screen.getAllByText("Sessions");
    expect(sessionsElements.length).toBeGreaterThan(0);

    const invocationsElements = screen.getAllByText("Invocations");
    expect(invocationsElements.length).toBeGreaterThan(0);
  });

  it("shows 'Component not found' when the source rejects with a 404", async () => {
    render(
      <Wrapper dataSource={notFoundSource()}>
        <AgentDetail backHref="/acme/agents" slug="missing-uuid" />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText(RE_NOT_FOUND)).toBeInTheDocument();
    });
    expect(screen.queryByText(RE_UNAVAILABLE)).not.toBeInTheDocument();
  });

  it("shows 'Component unavailable' (not 'not found') when the source rejects with a 5xx", async () => {
    render(
      <Wrapper dataSource={providerErrorSource()}>
        <AgentDetail backHref="/acme/agents" slug="flaky-uuid" />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText(RE_UNAVAILABLE)).toBeInTheDocument();
    });
    expect(screen.queryByText(RE_NOT_FOUND)).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: RE_BACK_TO_AGENTS })
    ).toHaveAttribute("href", "/acme/agents");
  });

  it("renders a 'Back to Agents' link in the not-found state when backHref is injected", async () => {
    render(
      <Wrapper dataSource={notFoundSource()}>
        <AgentDetail backHref="/acme/agents" slug="missing-uuid" />
      </Wrapper>
    );

    await waitFor(() => {
      expect(screen.getByText(RE_NOT_FOUND)).toBeInTheDocument();
    });
    expect(
      screen.getByRole("link", { name: RE_BACK_TO_AGENTS })
    ).toHaveAttribute("href", "/acme/agents");
  });

  it("renders a skeleton while loading (never the bare 'Loading…' text)", () => {
    render(
      <Wrapper dataSource={pendingSource()}>
        <AgentDetail backHref="/acme/agents" slug="pending-uuid" />
      </Wrapper>
    );

    expect(document.querySelector(SKELETON_SELECTOR)).toBeInTheDocument();
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(screen.queryByText(RE_NOT_FOUND)).not.toBeInTheDocument();
    expect(screen.queryByText(RE_UNAVAILABLE)).not.toBeInTheDocument();
  });

  it("renders the component name in the header", async () => {
    const detail = makeDetail({ name: "Expert Python Reviewer" });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByText("Expert Python Reviewer", { selector: "p" })
    ).toBeInTheDocument();
  });

  it("renders a header subtitle distinct from the title (path)", async () => {
    const detail = makeDetail({
      name: "My Orchestrator Agent",
      properties: { path: ".claude/agents/orchestrator.md", format: "md" },
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    const title = await screen.findByText("My Orchestrator Agent", {
      selector: "p",
    });
    const subtitle = screen.getByText(".claude/agents/orchestrator.md");
    expect(subtitle).toBeInTheDocument();
    expect(subtitle).not.toBe(title);
    expect(
      screen.getAllByText("My Orchestrator Agent", { ignore: VISIBLE_ONLY })
    ).toHaveLength(1);
  });

  it("renders the portable tail of a machine-absolute definition path", async () => {
    const detail = makeDetail({
      name: "My Orchestrator Agent",
      properties: {
        path: "/Users/someone/Code/proj/.claude/agents/orchestrator.md",
        format: "md",
      },
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("heading", { name: "My Orchestrator Agent" });
    expect(
      screen.getByText(".claude/agents/orchestrator.md")
    ).toBeInTheDocument();
    expect(screen.queryByText(RE_MACHINE_ROOTED_PATH)).toBeNull();
  });

  it("falls back to the identity key when no part of the path is portable", async () => {
    const detail = makeDetail({
      name: "My Orchestrator Agent",
      slug: "subagent::orchestrator-key",
      properties: {
        path: "/Users/someone/scratch/orchestrator.md",
        format: "md",
      },
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("heading", { name: "My Orchestrator Agent" });
    expect(screen.getByText("orchestrator-key")).toBeInTheDocument();
    expect(screen.queryByText(RE_MACHINE_ROOTED_PATH)).toBeNull();
  });

  it("falls back to the identity key when path equals the name", async () => {
    const detail = makeDetail({
      name: "Add comment to issue",
      slug: "tool::_add_comment_to_issue",
      properties: { path: "Add comment to issue", format: "md" },
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    await screen.findByRole("tab", { name: "Artifact" });
    expect(
      screen.getAllByText("Add comment to issue", { ignore: VISIBLE_ONLY })
    ).toHaveLength(1);
    const subtitle = screen.getByText("_add_comment_to_issue");
    expect(subtitle).toBeInTheDocument();
    expect(subtitle.textContent ?? "").not.toContain("::");
  });

  it("renders a Skill detail with malformed non-string version hashes without crashing", async () => {
    const detail = makeDetail({
      kind: AgentComponentKind.Skill,
      slug: "skill::claude-api",
      name: "claude-api",
      prompt: "Skill prompt text.",
      versions: [
        {
          hash: 12_345_678 as unknown as string,
          source: "",
          format: "md",
          createdAt: "2026-06-01T00:00:00.000Z",
          isCurrent: true,
          content: "Skill prompt text.",
        },
        {
          hash: 99 as unknown as string,
          source: "",
          format: "md",
          createdAt: "2026-05-01T00:00:00.000Z",
          isCurrent: false,
          content: "Older skill text.",
        },
      ],
      usageSessions: [
        {
          sessionId: "s1",
          branchName: "main",
          invocationCount: 1,
          versionHash: 12_345_678 as unknown as string,
        },
      ],
    });

    render(
      <Wrapper dataSource={agentDetailSource(detail)}>
        <AgentDetail backHref="/acme/agents" slug={detail.id} />
      </Wrapper>
    );

    expect(
      await screen.findByText("claude-api", { selector: "p" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(screen.getByText("Skill prompt text.")).toBeInTheDocument();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("resets the selected revision when navigating to a different component in place", async () => {
    const detailA = makeDetail({
      id: "uuid-A",
      slug: "skill::component-a",
      name: "Component A",
      kind: AgentComponentKind.Skill,
      prompt: "A current text.",
      versions: [
        {
          hash: "aaaaaaa0000",
          source: "",
          format: "md",
          createdAt: "2026-06-01T00:00:00.000Z",
          isCurrent: true,
          content: "A current text.",
        },
        {
          hash: "ccccccc2222",
          source: "",
          format: "md",
          createdAt: "2026-05-01T00:00:00.000Z",
          isCurrent: false,
          content: "A older text.",
        },
      ],
    });
    const detailB = makeDetail({
      id: "uuid-B",
      slug: "skill::component-b",
      name: "Component B",
      kind: AgentComponentKind.Skill,
      prompt: null,
      versions: [
        {
          hash: "ddddddd3333",
          source: "",
          format: "md",
          createdAt: "2026-06-02T00:00:00.000Z",
          isCurrent: true,
          content: "B current text.",
        },
        {
          hash: "eeeeeee4444",
          source: "",
          format: "md",
          createdAt: "2026-05-02T00:00:00.000Z",
          isCurrent: false,
          content: "B older text.",
        },
      ],
    });

    const scope = "test-inplace-nav";
    const source: AgentComponentsDataSource = {
      scope,
      honorsDateWindow: false,
      list: () => Promise.reject(new Error("list unused")),
      detail: () => Promise.reject(new Error("detail should be cache-served")),
    };
    const seededWrapper = ({ children }: { children: ReactNode }) => (
      <AppCoreStoryProviders
        queryData={[
          [agentComponentKeys.detail(scope, detailA.id), detailA],
          [agentComponentKeys.detail(scope, detailB.id), detailB],
        ]}
      >
        <AgentComponentsDataSourceProvider dataSource={source}>
          {children}
        </AgentComponentsDataSourceProvider>
      </AppCoreStoryProviders>
    );

    const { rerender } = render(
      <AgentDetail backHref="/acme/agents" slug={detailA.id} />,
      { wrapper: seededWrapper }
    );

    await screen.findByText("A current text.");
    expect(screen.getByRole("combobox").textContent).toContain("#aaaaaaa");

    rerender(<AgentDetail backHref="/acme/agents" slug={detailB.id} />);

    await waitFor(() => {
      expect(screen.getByText("B current text.")).toBeInTheDocument();
    });
    expect(screen.queryByText(RE_NO_CONTENT)).not.toBeInTheDocument();
    expect(screen.queryByText("A current text.")).not.toBeInTheDocument();
    const combo = screen.getByRole("combobox").textContent ?? "";
    expect(combo).toContain("#ddddddd");
    expect(combo).not.toContain("#aaaaaaa");
  });
});

function renderDetailWithNav(options: {
  detail: AgentComponentDetail;
  initialPath: string;
}) {
  const nav = createMemoryNavigation({
    initialPath: options.initialPath,
    orgSlug: "org-test",
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const apiAdapter = {
    resolveApiOrigin: () => "http://test.invalid",
    fetch: () => Promise.reject(new Error("no network in permalink tests")),
  };
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <NavigationProvider adapter={nav.adapter}>
        <AuthAdapterProvider adapter={createStaticAuthAdapter()}>
          <ApiAdapterProvider adapter={apiAdapter}>
            <AgentComponentsDataSourceProvider
              dataSource={agentDetailSource(options.detail)}
            >
              {children}
            </AgentComponentsDataSourceProvider>
          </ApiAdapterProvider>
        </AuthAdapterProvider>
      </NavigationProvider>
    </QueryClientProvider>
  );
  const view = render(
    <AgentDetail backHref="/acme/agents" slug={options.detail.id} />,
    { wrapper }
  );
  const { result } = renderHook(() => useNavigation(), { wrapper });
  return { nav, history: result.current, ...view };
}

function tabQuery(href: string): string | null {
  const q = href.indexOf("?");
  return new URLSearchParams(q === -1 ? "" : href.slice(q + 1)).get("tab");
}

describe("AgentDetail artifact shell routing (ISS-12645)", () => {
  it("lands on Artifact without consuming collection columns or metrics", async () => {
    const { nav } = renderDetailWithNav({
      detail: makeDetail(),
      initialPath:
        "/agents/detail?columns=owner,status&metrics=components,authors&tab=artifact",
    });
    expect(
      await screen.findByRole("tab", { name: "Artifact" })
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: DETAILS_TAB_AGENT_DETAILS_TITLE })
    ).not.toBeInTheDocument();
    expect(nav.getCurrentHref()).toContain("metrics=components,authors");
  });

  it.each(["branches", "evidence"])(
    "preserves the legacy %s permalink",
    async (tab) => {
      renderDetailWithNav({
        detail: makeDetail(),
        initialPath: `/agents/detail?tab=${tab}`,
      });
      const invocations = await screen.findByRole("tablist", {
        name: "Invocations",
      });
      expect(
        within(invocations).getByRole("tab", {
          name: tab === "branches" ? "Branches" : "Evidence",
        })
      ).toHaveAttribute("aria-selected", "true");
      expect(
        screen.getByRole("tablist", { name: "Artifact detail sections" })
      ).toBeInTheDocument();
    }
  );

  it("writes independent shell/subview params and follows browser navigation", async () => {
    const user = userEvent.setup();
    const { nav, history } = renderDetailWithNav({
      detail: makeDetail(),
      initialPath: "/agents/detail?columns=owner&metrics=authors",
    });
    const shell = await screen.findByRole("tablist", {
      name: "Artifact detail sections",
    });
    await user.click(within(shell).getByRole("tab", { name: "Details" }));
    await screen.findByRole("heading", {
      name: DETAILS_TAB_AGENT_DETAILS_TITLE,
    });
    expect(tabQuery(nav.getCurrentHref())).toBe("details");
    expect(nav.getHistory()).toHaveLength(2);
    await user.click(within(shell).getByRole("tab", { name: "Sessions" }));
    const invocations = screen.getByRole("tablist", { name: "Invocations" });
    await user.click(
      within(invocations).getByRole("tab", { name: "Evidence" })
    );
    expect(tabQuery(nav.getCurrentHref())).toBe("sessions");
    expect(nav.getCurrentHref()).toContain("view=evidence");
    expect(nav.getCurrentHref()).toContain("columns=owner");
    expect(nav.getCurrentHref()).toContain("metrics=authors");
    act(() => history.back());
    await screen.findByRole("heading", {
      name: DETAILS_TAB_AGENT_DETAILS_TITLE,
    });
    act(() => history.forward());
    expect(screen.getByRole("tab", { name: "Evidence" })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    act(() => history.back());
    await screen.findByRole("heading", {
      name: DETAILS_TAB_AGENT_DETAILS_TITLE,
    });
    act(() => history.back());
    expect(
      await screen.findByRole("heading", { name: "Definition" })
    ).toBeInTheDocument();
  });

  it("falls back to Artifact for an unknown tab", async () => {
    renderDetailWithNav({
      detail: makeDetail(),
      initialPath: "/agents/detail?tab=bogus",
    });
    expect(
      await screen.findByRole("tab", { name: "Artifact" })
    ).toHaveAttribute("aria-selected", "true");
  });
});

const VISIBLE_ONLY = "script, style, h1";
