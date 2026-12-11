export const RETIRED_LABS_SETTING_KEYS = [
  "agent-type-roster-incomplete",
  "agents-count-column-alignment",
  "agents-loc-per-dollar-display",
  "cloud-read-cutover-gate",
  "component-versions-truncated",
  "compute-progress-count",
  "branches-server-pagination",
  "branches-cost-coverage-agreement",
  "grid-table-v2",
  "detail-route-loading-state",
  "github-clerk-credentials",
  "session-linked-artifacts-reachable",
  "session-loc-pr-attribution",
  "session-timeline-axis-reconciliation",
  "session-trace-slash-command-chip",
  "sessions-loc-per-dollar-coverage",
  "sessions-subagent-transcript-disclosure",
  "sessions-transcript-sync-status",
  "sessions-status-pill-sync-state",
  "sessions-honest-unknown-states",
  "sessions-displayed-status-parity",
  "sessions-owner-name-resolution",
  "sessions-row-state-chip-parity",
  "summary-strip-column-cardinality",
  "summary-strip-density",
  "summary-strip-density-tier",
  "sessions-row-qualifiers-column",
  "sessions-detail-prototype-parity",
  "session-duration-unmeasurable-span",
  "grid-table-width-budget",
  "session-timeline-jump-feedback",
  "session-phase-confidence-disclosure",
  "session-activity-phases",
  "collapsible-import-splash",
  "startupReadinessExperience",
  "guest-onboarding",
  "valueNumeratorV2",
  "sessions-change-pr-filters",
  "sessions-grid-fold-legibility",
  "session-timeline-column-hit-target",
  "sessions-cost-breakdown",
  "sessions-cost-billing-honesty",
  "desktopPosthogFlags",
  "sessions-merged-loc-rung",
  "loopCompletedNotificationsEnabled",
  "routines",
  "auditBot",
  "updateAndRestartEnabled",
  "commandSigningEnforcementEnabled",
  "sessions-custom-date-window",
  "agent-collaboration-network",
  "sessions-delivery-card-no-data",
  "session-timeline-source-extent",
  "branch-detail-measured-checks",
  "branch-detail-pr-base-and-author",
  "terminalInstallFailureNotifications",
  "member-self-service-install",
  "agents-default-sort-usage",
  "agents-detail-honesty",
  "agents-invocations-dedupe",
  "artifact-cell-primitives",
  "branches-pinned-name-column",
  "branches-summary-honest-loading",
  "chart-distinguishable-series",
  "custom-field-editor-contracts",
  "insights-spend-outcome",
  "metric-delta-neutral-pill",
  "metric-delta-unified-pill",
  "session-claude-reported-cost",
  "session-launch-attribution",
  "session-timeline-coverage-disclosure",
  "session-tokens-recorded-honesty",
  "session-touched-branches",
  "session-trace-idle-rows",
  "session-transcript-never-expected",
  "sessions-comment-count-tag",
  "sessions-summary-honest-loading",
  "requestsLiveRefresh",
  "alwaysAllowRules",
  "autoApprovalRules",
  "defaultApprovalTier",
  "cloudCommandsPaused",
  "eligible-branch-navigation",
] as const;

export const LABS_SETTING_KEY_LEDGER: readonly string[] = [
  "activity-coverage-diagnostics",
  "agent-collaboration-network",
  "agent-type-roster-incomplete",
  "agentCoachingPacks",
  "agentCoachingTips",
  "agents-bounded-page-data",
  "agents-card-attribute-labels",
  "agents-count-column-alignment",
  "agents-default-sort-usage",
  "agents-definition-empty-state-honesty",
  "agents-detail-honesty",
  "agents-invocations-dedupe",
  "agents-loc-per-dollar-display",
  "agents-source-provenance-honesty",
  "agents-type-tab-overflow",
  "agentsNav",
  "artifact-cell-primitives",
  "eligible-branch-navigation",
  "auditBot",
  "boot-import-degraded-terminal",
  "branch-detail-measured-checks",
  "branch-detail-metric-honesty",
  "branch-detail-pr-base-and-author",
  "branch-timeline-cost-fallback-marker",
  "branches-cohort-transparency",
  "branches-cost-coverage-agreement",
  "branches-pinned-name-column",
  "branches-summary-honest-loading",
  "branches-server-pagination",
  "chart-distinguishable-series",
  "claudeCodeOtelCapture",
  "cloud-read-cutover-gate",
  "cloudCommandsPaused",
  "cloudConnectionEnabled",
  "collapsible-import-splash",
  "collectClaudeEnabled",
  "collectCopilotEnabled",
  "collectCursorEnabled",
  "collectGrokEnabled",
  "commandSigningEnforcementEnabled",
  "component-versions-truncated",
  "compute-progress-count",
  "custom-field-editor-contracts",
  "db-ahead-banner",
  "desktopPosthogFlags",
  "detail-route-loading-state",
  "docsHelp",
  "github-clerk-credentials",
  "grid-table-v2",
  "grid-table-width-budget",
  "guest-onboarding",
  "insights-spend-outcome",
  "labsNav",
  "localSessionAuthoredPrGate",
  "loopCompletedNotificationsEnabled",
  "member-self-service-install",
  "metric-delta-neutral-pill",
  "metric-delta-unified-pill",
  "opencode-withheld-diagnostics",
  "planExtractionEnabled",
  "requestsLiveRefresh",
  "alwaysAllowRules",
  "autoApprovalRules",
  "defaultApprovalTier",
  "routines",
  "session-activity-phases",
  "session-claude-reported-cost",
  "session-detail-read-source",
  "session-duration-unmeasurable-span",
  "session-launch-attribution",
  "session-linked-artifacts-reachable",
  "session-loc-pr-attribution",
  "session-metric-population-disclosure",
  "session-phase-confidence-disclosure",
  "session-timeline-axis-reconciliation",
  "session-timeline-column-hit-target",
  "session-timeline-coverage-disclosure",
  "session-timeline-jump-feedback",
  "session-timeline-source-extent",
  "session-timeline-synthesized-cost",
  "session-tokens-recorded-honesty",
  "session-touched-branches",
  "session-trace-evidence-disclosure",
  "session-trace-idle-rows",
  "session-trace-slash-command-chip",
  "session-transcript-never-expected",
  "sessionCompletionNotifications",
  "sessions-branches-tab-titles",
  "sessions-change-pr-filters",
  "sessions-comment-count-tag",
  "sessions-cost-billing-honesty",
  "sessions-cost-breakdown",
  "sessions-custom-date-window",
  "sessions-delivery-card-no-data",
  "sessions-detail-prototype-parity",
  "sessions-displayed-status-parity",
  "sessions-grid-fold-legibility",
  "sessions-honest-unknown-states",
  "sessions-loc-per-dollar-coverage",
  "sessions-merged-loc-rung",
  "sessions-owner-name-resolution",
  "sessions-row-qualifiers-column",
  "sessions-row-state-chip-parity",
  "sessions-status-pill-sync-state",
  "sessions-subagent-transcript-disclosure",
  "sessions-summary-honest-loading",
  "sessions-transcript-sync-status",
  "showRedactedSyncLevel",
  "startupReadinessExperience",
  "stoppedLaneReadiness",
  "subscriptionSessionLimits",
  "summary-strip-column-cardinality",
  "summary-strip-density",
  "summary-strip-density-tier",
  "tag-create-color",
  "terminalInstallFailureNotifications",
  "threadViewershipSignal",
  "transcriptSyncEnabled",
  "updateAndRestartEnabled",
  "valueNumeratorV2",
  "verboseLogging",
];

const REGISTRY_MODULE = "apps/desktop/src/shared/feature-flags.ts";
const LEDGER_MODULE =
  "apps/desktop/src/main/settings/labs-setting-key-ledger.ts";

export const LabsSettingKeyViolationKind = {
  SweepEntryMissing: "sweep_entry_missing",
  LedgerEntryMissing: "ledger_entry_missing",
  StillRegisteredButSwept: "still_registered_but_swept",
} as const;
export type LabsSettingKeyViolationKind =
  (typeof LabsSettingKeyViolationKind)[keyof typeof LabsSettingKeyViolationKind];

export type LabsSettingKeyViolation = {
  kind: LabsSettingKeyViolationKind;
  key: string;
  remedy: string;
};

export type LabsSettingKeySources = {
  registryKeys: readonly string[];
  retiredKeys: readonly string[];
  ledgerKeys: readonly string[];
};

export function findLabsSettingKeyLedgerViolations(
  sources: LabsSettingKeySources
): LabsSettingKeyViolation[] {
  const registry = new Set(sources.registryKeys);
  const retired = new Set(sources.retiredKeys);
  const ledger = new Set(sources.ledgerKeys);
  const violations: LabsSettingKeyViolation[] = [];

  for (const key of ledger) {
    if (registry.has(key) || retired.has(key)) {
      continue;
    }
    violations.push({
      kind: LabsSettingKeyViolationKind.SweepEntryMissing,
      key,
      remedy: `"${key}" was removed from the flag registry but never added to RETIRED_LABS_SETTING_KEYS in ${LEDGER_MODULE}. Until it is, every profile that ever toggled it keeps that key in its persisted store and SettingsStore.getAll() keeps reporting it. Add "${key}" to RETIRED_LABS_SETTING_KEYS — or restore its ${REGISTRY_MODULE} entry if the removal was unintended.`,
    });
  }

  for (const key of new Set([...registry, ...retired])) {
    if (ledger.has(key)) {
      continue;
    }
    violations.push({
      kind: LabsSettingKeyViolationKind.LedgerEntryMissing,
      key,
      remedy: `"${key}" is missing from LABS_SETTING_KEY_LEDGER in ${LEDGER_MODULE}. The ledger is the only record that survives a retirement, so a key absent from it can later be dropped from the registry with no sweep entry and nothing would notice. Add "${key}" to LABS_SETTING_KEY_LEDGER.`,
    });
  }

  for (const key of registry) {
    if (!retired.has(key)) {
      continue;
    }
    violations.push({
      kind: LabsSettingKeyViolationKind.StillRegisteredButSwept,
      key,
      remedy: `"${key}" is registered in ${REGISTRY_MODULE} AND listed in RETIRED_LABS_SETTING_KEYS in ${LEDGER_MODULE}. removeRetiredKeys deletes it on every boot, so a user who turns this toggle on loses it at the next launch. Either finish the retirement by removing the registry entry, or — if the flag was deliberately re-registered — drop the sweep entry and clear the residue ONCE behind a sentinel, the way "agent-collaboration-network" does.`,
    });
  }

  return violations;
}

export function describeLabsSettingKeyViolations(
  violations: readonly LabsSettingKeyViolation[]
): string {
  return violations
    .map((violation) => `[${violation.kind}] ${violation.remedy}`)
    .join("\n");
}
