import type { AgentComponentInvocationReadPage } from "./agent-component-invocation.ts";
import type { InvocationLocPerDollarUncoveredOperand } from "./agent-component-invocation-lines.ts";
import type { AgentSessionListItem } from "./agent-session.js";
import type { CohortDeliveryMetrics } from "./analytics.js";
import type { BranchRow } from "./branch.js";
import {
  type ComponentSourceKind,
  type ComponentSourceProvenance,
  resolveComponentSource,
} from "./component-source.ts";

export const AGENT_COMPONENT_INVENTORY_CAP = 5000;

/**
 * ISS-5464: how many session summaries a component detail's `sessionsTab` may
 * carry.
 *
 * This is a PAYLOAD bound, not a truth bound. The detail's `sessions` field is
 * the true, uncapped session count and stays authoritative; this only bounds how
 * many individual `AgentSessionListItem` records travel with the response.
 *
 * The value is the number of rows the Sessions tab actually renders
 * (`AGENTS_PAGE_SIZE` in `packages/app/agents/lib/agents-timeframe.ts`, held
 * equal by `detail-sessions-tab-truncation-total.test.tsx` — the lockstep guard
 * lives on the `packages/app` side because that is the only side that may
 * import both constants). Before this bound the read shipped up to 1,000
 * fully-enriched session summaries — a fan-out ISS-9855 has since removed, measured
 * at 1_656_281 of 2_185_823 response bytes for a component with 1218 sessions —
 * and the tab then discarded 95% of them in a `slice(0, 50)`.
 *
 * The rows are chosen by `lastActivityAt DESC` in SQL, so the retained slice is
 * the recency head of the session-id set the detail read saw. ISS-9855: that
 * set is now sorted by `lastInvokedAt DESC` (the recency signal from the usage
 * groupBy) instead of arriving from an unordered group-by, so this producer's
 * 50 rows ARE its most-recently-invoked sessions.
 *
 * That does NOT license the tab to say "most recent" (whitlockk review): the
 * desktop reader projects the same field from a local source that silently
 * drops ids it cannot hydrate (`local-detail-session-tabs.ts`), so the claim
 * would be false there. The notice stays recency-neutral.
 */
export const AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS = 50;

export const AgentComponentKind = {
  Subagent: "subagent",
  Command: "command",
  Skill: "skill",
  Workflow: "workflow",
  Mcp: "mcp",
  Hook: "hook",
  Config: "config",
  Plugin: "plugin",
  Tool: "tool",
  Orchestration: "orchestration",
} as const;
export type AgentComponentKind =
  (typeof AgentComponentKind)[keyof typeof AgentComponentKind];

export const Harness = {
  Claude: "claude",
  Codex: "codex",
  Opencode: "opencode",
  Both: "both",
} as const;
export type Harness = (typeof Harness)[keyof typeof Harness];

export const SourceType = {
  Pack: "pack",
  Repo: "repo",
  Local: "local",
  Server: "server",
  Scope: "scope",
} as const;
export type SourceType = (typeof SourceType)[keyof typeof SourceType];

export const AgentComponentSortKey = {
  Name: "name",
  Type: "type",
  Metric: "metric",

  Source: "source",
  Harness: "harness",
  Invocations: "invocations",
  Sessions: "sessions",
} as const;
export type AgentComponentSortKey =
  (typeof AgentComponentSortKey)[keyof typeof AgentComponentSortKey];

export const AgentComponentSortDir = {
  Asc: "asc",
  Desc: "desc",
} as const;
export type AgentComponentSortDir =
  (typeof AgentComponentSortDir)[keyof typeof AgentComponentSortDir];

export const AgentComponentGroupBy = {
  None: "none",
  Type: "type",

  Collaborators: "collaborators",
  Harness: "harness",
} as const;
export type AgentComponentGroupBy =
  (typeof AgentComponentGroupBy)[keyof typeof AgentComponentGroupBy];

export const AgentMetricMode = {
  LocPerDollar: "loc-per-dollar",
  ValueIndex: "value-index",
} as const;
export type AgentMetricMode =
  (typeof AgentMetricMode)[keyof typeof AgentMetricMode];

export const LEGACY_AGENT_METRIC_MODES: Readonly<
  Record<string, AgentMetricMode>
> = {
  "kloc-per-dollar": AgentMetricMode.LocPerDollar,
  "dollar-per-kloc": AgentMetricMode.LocPerDollar,
};

export type AgentComponent = {
  id: string;

  slug: string;
  name: string;
  kind: AgentComponentKind;
  sourceType: SourceType;

  source: string;

  honestSource?: AgentComponentHonestSource;
  harness: Harness;
  /**
   * ISS-14341: the individual harnesses a `Harness.Both` component ran in, so a
   * single-harness facet matches it only for those. Additive and optional: a
   * producer that predates it (an installed Desktop build), or one that cannot
   * recover the set, omits it, and a `Both` row without it keeps matching every
   * individual harness.
   */
  harnesses?: Harness[];

  invocations: number | null;
  sessions: number | null;

  locPerDollar: number | null;

  locPerDollarUncoveredOperand?: InvocationLocPerDollarUncoveredOperand;
  /**
   * @deprecated ISS-4667 — the KLOC-unit predecessor of {@link locPerDollar}.
   * Present ONLY so a producer that predates ISS-4667 is still understood on
   * read (resolve via `resolveLocPerDollar`, which scales it into LOC/$). Never
   * emitted by this repo's producers and never rendered directly.
   */
  klocPerDollar?: number | null;
  trend: readonly number[];

  collaborators: readonly string[];

  owner?: string;

  versionId?: string;

  fingerprint?: string;

  versionCount?: number;

  packIds?: string[];

  computeTargetIds: string[];

  firstSeenAt: string;

  lastSeenAt: string;

  lastInvokedAt?: string;
};

export type AgentComponentQueryFilters = {
  kinds?: readonly AgentComponentKind[];

  collaborator?: string;
  source?: string;
  harness?: Harness;
  search?: string;
  limit?: number;
  offset?: number;

  startDate?: string;

  endDate?: string;
};

export type AgentComponentListResponse = {
  items: AgentComponent[];
  total: number;
  hasMore?: boolean;
};

export type AgentComponentProperties = {
  path: string;

  format: string;

  model?: string;

  allowedTools?: readonly string[];

  server?: {
    url: string;
    auth: string;
    health: string;
  };

  maxConcurrency?: number;

  orchestrates?: readonly string[];
};

export type ComponentVersion = {
  hash: string;

  definitionHash?: string;

  normalizerContractVersion?: number;

  source: string;

  sourceKind?: ComponentSourceKind;

  format: string;

  createdAt: string;

  isCurrent: boolean;

  content: string;

  forkedFromHash?: string;
};

export type ComponentVersionRow = {
  contentHash: string;

  definitionHash?: string;

  normalizerContractVersion?: number;

  source: string | null;

  format: string | null;

  createdAt: string;

  content: string;

  authored?: boolean;

  forkedFromHash?: string;
};

export function buildComponentVersions(
  rows: readonly ComponentVersionRow[],
  currentHash: string | null,
  provenance: ComponentSourceProvenance
): ComponentVersion[] {
  const observedHashes = new Set(
    rows.filter((r) => r.authored !== true).map((r) => r.contentHash)
  );
  const visibleRows = rows.filter(
    (r) => r.authored !== true || !observedHashes.has(r.contentHash)
  );
  const hasCurrentMatch =
    currentHash != null &&
    visibleRows.some((r) => r.contentHash === currentHash);
  const fallbackCurrentIndex = visibleRows.findIndex(
    (r) => r.authored !== true
  );
  return visibleRows.map((r, index) => {
    const resolvedSource = resolveComponentSource(r.source, provenance);
    return {
      hash: r.contentHash,

      ...(r.definitionHash == null ? {} : { definitionHash: r.definitionHash }),
      ...(r.normalizerContractVersion == null
        ? {}
        : { normalizerContractVersion: r.normalizerContractVersion }),
      source: resolvedSource.value,

      ...(resolvedSource.kind == null
        ? {}
        : { sourceKind: resolvedSource.kind }),
      format: r.format ?? "md",
      createdAt: r.createdAt,
      isCurrent: hasCurrentMatch
        ? r.contentHash === currentHash
        : index === fallbackCurrentIndex,
      content: r.content,
      ...(r.forkedFromHash == null ? {} : { forkedFromHash: r.forkedFromHash }),
    };
  });
}

export const ComponentResolvedState = {
  Resolved: "resolved",
  Unresolved: "unresolved",
  Inaccessible: "inaccessible",
  Missing: "missing",
} as const;
export type ComponentResolvedState =
  (typeof ComponentResolvedState)[keyof typeof ComponentResolvedState];

export const SourceOccurrenceType = {
  Repository: "repository",
  Local: "local",
  Pack: "pack",
  StaticFile: "static_file",
  Distributed: "distributed",
  BuiltinClaude: "builtin_claude",
  BuiltinCodex: "builtin_codex",
} as const;
export type SourceOccurrenceType =
  (typeof SourceOccurrenceType)[keyof typeof SourceOccurrenceType];

const SOURCE_OCCURRENCE_TYPE_VALUES = new Set<string>(
  Object.values(SourceOccurrenceType)
);

export function normalizeSourceOccurrenceType(
  value: string | null | undefined
): SourceOccurrenceType {
  if (value && SOURCE_OCCURRENCE_TYPE_VALUES.has(value)) {
    return value as SourceOccurrenceType;
  }
  return SourceOccurrenceType.Local;
}

export const DefinitionVersionEditorRole = {
  Discoverer: "discoverer",
  Editor: "editor",
} as const;
export type DefinitionVersionEditorRole =
  (typeof DefinitionVersionEditorRole)[keyof typeof DefinitionVersionEditorRole];

export const SourceAccessState = {
  Accessible: "accessible",
  Inaccessible: "inaccessible",
} as const;
export type SourceAccessState =
  (typeof SourceAccessState)[keyof typeof SourceAccessState];

export type SourceOccurrence = {
  occurrenceType: SourceOccurrenceType;

  accessState: SourceAccessState;

  repoFullName: string | null;

  repoPath: string | null;

  repoCommit: string | null;

  computeTargetId: string | null;

  localPath: string | null;

  packId: string | null;

  firstSeenAt: string;

  lastSeenAt: string;
};

export type AgentComponentDetail = AgentComponent & {
  invocationRows?: AgentComponentInvocationReadPage;

  properties: AgentComponentProperties;

  prompt: string | null;

  versions: readonly ComponentVersion[];

  versionsTruncated?: boolean;

  resolvedState: ComponentResolvedState;

  sessionsTab: readonly AgentSessionListItem[];

  sessionsTabTruncated: boolean;

  branchesTab: readonly BranchRow[];

  branchesTabTruncated: boolean;

  sessionsTabNextCursor?: string | null;

  provenance: {
    computeTargetId: string;
    installPath?: string;
    scope?: string;
    projectPath?: string;
  }[];

  installers?: readonly string[];

  usageSessions: {
    sessionId: string;
    branchName?: string | null;
    invocationCount: number;

    versionHash?: string | null;

    definitionHash?: string | null;
  }[];

  analyticsKey?: string;

  analyticsFingerprint?: string;
} & CohortDeliveryMetrics;

export type AgentComponentsChange = {
  componentId?: string;
};

export type AgentComponentHonestSource = {
  hasProvenance: boolean;

  source: string | null;

  sourceType: SourceType;
};

export type ComponentModelTrendPoint = {
  day: string;

  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;

  estimatedCostUsd: number | null;

  latencyAvgMs: number | null;

  latencyMaxMs: number | null;

  compactionCount: number;
};

export type ComponentModelTrendResponse = {
  componentKind: string;
  componentKey: string;
  windowDays: number;
  points: ComponentModelTrendPoint[];
};

export type SubagentFrequencyPoint = {
  day: string;

  sessionCount: number;

  invocations: number;
};

export type SubagentFrequencyResponse = {
  subagentKey: string;
  windowDays: number;
  points: SubagentFrequencyPoint[];
};

export type SkillLoadedResponse = {
  skillKey: string;

  existsInInventory: boolean;

  hasUsage: boolean;

  totalInvocations: number;

  lastUsedAt: string | null;
};

const LOC_PER_DOLLAR_VERIFIABILITY: Record<AgentComponentKind, boolean> = {
  [AgentComponentKind.Subagent]: true,

  [AgentComponentKind.Skill]: false,
  [AgentComponentKind.Command]: false,

  [AgentComponentKind.Plugin]: false,
  [AgentComponentKind.Mcp]: false,
  [AgentComponentKind.Tool]: false,
  [AgentComponentKind.Orchestration]: false,
  [AgentComponentKind.Workflow]: false,
  [AgentComponentKind.Hook]: false,
  [AgentComponentKind.Config]: false,
};

export const LOC_PER_DOLLAR_VERIFIABLE_KINDS: ReadonlySet<AgentComponentKind> =
  new Set(
    (Object.keys(LOC_PER_DOLLAR_VERIFIABILITY) as AgentComponentKind[]).filter(
      (kind) => LOC_PER_DOLLAR_VERIFIABILITY[kind]
    )
  );

export function isLocPerDollarVerifiableKind(
  kind: AgentComponentKind
): boolean {
  return LOC_PER_DOLLAR_VERIFIABILITY[kind] === true;
}

export const PLUGIN_CHILD_KINDS: readonly AgentComponentKind[] = [
  AgentComponentKind.Skill,
  AgentComponentKind.Command,
  AgentComponentKind.Subagent,
  AgentComponentKind.Mcp,
];

export const PLUGIN_CHILD_KIND_SET: ReadonlySet<AgentComponentKind> = new Set(
  PLUGIN_CHILD_KINDS
);

export const AGENT_COMPONENT_LIST_MAX_OFFSET = 10_000;

export const COMPONENT_LOC_PER_DOLLAR_NUMERATOR = "lines changed";

export const COMPONENT_LOC_PER_DOLLAR_POPULATION =
  "the sessions that used this component";

export const COMPONENT_LOC_PER_DOLLAR_DENOMINATOR =
  "estimated cost across the sessions that used this component";

export type AgentComponentFrequency = {
  windowDays: number;
  points: Pick<SubagentFrequencyPoint, "day" | "invocations">[];
};
