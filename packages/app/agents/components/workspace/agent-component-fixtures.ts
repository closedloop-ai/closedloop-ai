// gardener-support: test and story data, not shipped

import {
  type AgentComponent,
  type AgentComponentDetail,
  AgentComponentKind,
  type AgentComponentListResponse,
  ComponentResolvedState,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { EMPTY_COHORT_DELIVERY_METRICS } from "@repo/api/src/types/analytics";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";

export function makeComponent(
  overrides: Partial<AgentComponent>
): AgentComponent {
  return {
    id: overrides.id ?? "uuid-default",
    slug: overrides.slug ?? overrides.id ?? "subagent::uuid-default",
    name: overrides.name ?? "Default Component",
    kind: overrides.kind ?? AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "repo-a",
    harness: Harness.Claude,
    invocations: 10,
    sessions: 3,
    locPerDollar: 2.5,
    trend: [],
    collaborators: [],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    ...overrides,
  };
}

export const FIXTURE_COMPONENTS: AgentComponent[] = [
  makeComponent({
    id: "uuid-sub-1",
    slug: "subagent::orchestrator",
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
  }),
  makeComponent({
    id: "uuid-cmd-1",
    slug: "command::code-review",
    name: "Code Review Command",
    kind: AgentComponentKind.Command,
  }),
  makeComponent({
    id: "uuid-skill-1",
    slug: "skill::python",
    name: "Python Expert Skill",
    kind: AgentComponentKind.Skill,
  }),
];

export function makeDetail(
  overrides: Partial<AgentComponentDetail> = {}
): AgentComponentDetail {
  return {
    ...EMPTY_COHORT_DELIVERY_METRICS,
    id: "uuid-detail-1",
    slug: "subagent::orchestrator",
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/repo",
    harness: Harness.Claude,
    invocations: 42,
    sessions: 7,
    locPerDollar: 3.14,
    trend: [1, 2, 3],
    collaborators: ["bob"],
    computeTargetIds: [],
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-06-01T00:00:00.000Z",
    properties: { path: ".claude/agents/orchestrator.md", format: "md" },
    prompt:
      "You are an expert orchestrator agent. Coordinate work efficiently.",
    versions: [],
    resolvedState: ComponentResolvedState.Unresolved,
    sessionsTab: [],
    sessionsTabTruncated: false,
    branchesTab: [],
    branchesTabTruncated: false,
    provenance: [],
    usageSessions: [],
    ...overrides,
  };
}

export const AGENT_COMPONENTS_HTTP_SCOPE = "agent-components:http";

export function periodOverPeriodDataSource(
  current: AgentComponent[],
  previous: AgentComponent[],
  options: { scope?: string; honorsDateWindow?: boolean } = {}
): AgentComponentsDataSource {
  return {
    scope: options.scope ?? AGENT_COMPONENTS_HTTP_SCOPE,
    honorsDateWindow: options.honorsDateWindow ?? true,
    list: (filters) => {
      const isPreceding = typeof filters.endDate === "string";
      const items = isPreceding ? previous : current;
      return Promise.resolve({
        items,
        total: items.length,
      } satisfies AgentComponentListResponse);
    },
    detail: () => Promise.reject(new Error("detail unused in list tests")),
  };
}

export function agentDetailSource(
  detail: AgentComponentDetail
): AgentComponentsDataSource {
  return {
    scope: "test-detail",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in detail tests")),
    detail: () => Promise.resolve(detail),
  };
}

export const USAGE_FIXTURE_COMPONENTS: AgentComponent[] = [
  makeComponent({
    id: "uuid-sub-usage",
    slug: "subagent::usage",
    name: "Usage Orchestrator",
    kind: AgentComponentKind.Subagent,
    invocations: 731,
    sessions: 17,
  }),
  makeComponent({
    id: "uuid-cmd-usage",
    slug: "command::usage",
    name: "Usage Command",
    kind: AgentComponentKind.Command,
    invocations: 482,
    sessions: 9,
  }),
];
