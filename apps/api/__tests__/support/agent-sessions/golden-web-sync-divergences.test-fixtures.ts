export type CloudDivergenceScope = "corpus" | { sessionId: string };

export type CloudDivergence = {
  scope: CloudDivergenceScope;
  key: string;
  ticket: string;
  actual: unknown;
  note: string;
};

export type StructuralExclusion = {
  key: string;
  ticket: string;
  reason: string;
  vacuousAtZero?: boolean;
};

export const TICKET_ID = /^(FEA|ISS)-\d+$/;

export const HARD_PARITY_FLOOR_KEYS = [
  "cloud.session.status",
  "cloud.session.harness",
  "cloud.session.primaryModel",
  "cloud.session.modelsUsed",
  "cloud.session.tokensByModel",
  "cloud.session.turns.user",
  "cloud.session.turns.assistant",
] as const;

export const HARD_CORPUS_FLOOR_KEYS = [
  "cloud.corpus.store_tokens_by_model",
  "cloud.corpus.sessions_imported",
  "cloud.corpus.sessions_by_status_store",
  "cloud.window.usage_totals",
  "cloud.window.cost_usd_store",
  "cloud.window.per_model_spend_usd",
  "cloud.window.tool_events",
  "cloud.tz.heatmap_day_totals",
  "cloud.core.tool_counts",
  "cloud.sessions_page",
] as const;

export const MAX_REGISTERED_DIVERGENCES = 12;

export const CLOUD_KNOWN_DIVERGENCES: CloudDivergence[] = [];

export const CLOUD_STRUCTURAL_EXCLUSIONS: StructuralExclusion[] = [
  {
    key: "cloud.workflow.*",
    ticket: "ISS-4754",
    reason:
      "no cloud counterpart — fetchAgentPipelineGraph returns a graph, not the flat scalars the oracle pins",
  },
  {
    key: "cloud.kpi.merged",
    ticket: "ISS-4754",
    reason:
      "different semantics by design — the cloud counts mergedAt-windowed PRs while the oracle's pr_captured counts PR ARTIFACTS; they are not the same quantity",
  },
  {
    key: "cloud.kpi.ttm",
    ticket: "ISS-4754",
    reason: "different semantics by design (cloud service.ts:195)",
  },
  {
    key: "cloud.chart.branchesWithoutPr",
    ticket: "ISS-5828",
    reason:
      "the cloud hardcodes availability; the desktop side lacks account-scoped repository-default authority",
  },
  {
    key: "cloud.tile.orgOnly",
    ticket: "ISS-4754",
    reason:
      "kpi:backlog, reviewQueue, reviewerLoad and checkStatus are cloud-only org tiles — frozen in the cloud fixture, never compared to a desktop value that does not exist",
  },
  {
    key: "cloud.tz.autonomy_by_day",
    ticket: "ISS-4754",
    reason:
      "ruling 4 asks for this axis, but the cloud emits NO autonomyTrend producer at all (zero references in apps/api; packages/loops-api/src/insights.ts documents it as desktop-only), so there is no value to compare. Tracked for its own ticket per ruling 7.",
  },
  {
    key: "cloud.kpi.klocFamily",
    ticket: "ISS-4754",
    reason:
      "enrichment never runs for the hermetic corpus, so KLOC/PR-size sign as 0/null on BOTH sides",
    vacuousAtZero: true,
  },
  {
    key: "cloud.sessions_page.running_filter_matches",
    ticket: "ISS-4754",
    reason:
      "the whole corpus is terminal, so both sides are 0 — equality here proves both are empty, not that the filter agrees",
    vacuousAtZero: true,
  },
];

export function cloudScopeId(scope: CloudDivergenceScope): string | null {
  return scope === "corpus" ? null : scope.sessionId;
}

export function cloudKey(scope: CloudDivergenceScope, key: string): string {
  return `${cloudScopeId(scope) ?? "corpus"} ${key}`;
}

export function findCloudDivergence(
  scope: CloudDivergenceScope,
  key: string
): CloudDivergence | undefined {
  const id = cloudScopeId(scope);
  return CLOUD_KNOWN_DIVERGENCES.find(
    (entry) => cloudScopeId(entry.scope) === id && entry.key === key
  );
}
