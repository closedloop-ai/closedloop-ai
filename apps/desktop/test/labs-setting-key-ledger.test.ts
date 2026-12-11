import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import {
  describeLabsSettingKeyViolations,
  findLabsSettingKeyLedgerViolations,
  LABS_SETTING_KEY_LEDGER,
  LabsSettingKeyViolationKind,
  RETIRED_LABS_SETTING_KEYS,
} from "../src/main/settings/labs-setting-key-ledger.js";
import { FEATURE_FLAGS } from "../src/shared/feature-flags.js";
import { REGISTRY_MEMBERSHIP_WITNESS } from "./feature-flags-registry-membership-witness.js";
import {
  cleanupFeatureFlagStores,
  makeFeatureFlagStore,
} from "./feature-flags-store-fixture.js";

afterEach(cleanupFeatureFlagStores);

const REGISTRY_KEYS = FEATURE_FLAGS.map((def) => def.key);

const SWEEP_ARRAY_PATTERN = /RETIRED_LABS_SETTING_KEYS/;
const LEDGER_MODULE_PATTERN = /labs-setting-key-ledger\.ts/;
const LEDGER_ARRAY_PATTERN = /LABS_SETTING_KEY_LEDGER/;
const RETIRED_FIXTURE_KEY_PATTERN = /tag-create-color/;

const LEDGER_HISTORICAL_KEYS: readonly string[] = [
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

test("ISS-6523: the live registry, the retirement sweep and the ledger reconcile", () => {
  const violations = findLabsSettingKeyLedgerViolations({
    registryKeys: REGISTRY_KEYS,
    retiredKeys: RETIRED_LABS_SETTING_KEYS,
    ledgerKeys: LABS_SETTING_KEY_LEDGER,
  });

  assert.deepEqual(
    violations,
    [],
    `\n${describeLabsSettingKeyViolations(violations)}`
  );
});

test("ISS-6523: the ledger is append-only — entries are never deleted", () => {
  const present = new Set(LABS_SETTING_KEY_LEDGER);
  const dropped = LEDGER_HISTORICAL_KEYS.filter((key) => !present.has(key));

  assert.deepEqual(
    dropped,
    [],
    `LABS_SETTING_KEY_LEDGER no longer carries: ${dropped.join(", ")}. The ledger is the only record that survives a retirement, so deleting an entry is indistinguishable from the omission this gate exists to catch, and it re-opens the persisted-residue bleed on every install that has not launched since the toggle existed. Restore the entry in apps/desktop/src/main/settings/labs-setting-key-ledger.ts.`
  );
  assert.equal(
    new Set(LABS_SETTING_KEY_LEDGER).size,
    LABS_SETTING_KEY_LEDGER.length,
    "LABS_SETTING_KEY_LEDGER must not contain duplicate keys"
  );
});

test("ISS-6523: the witness advances with the ledger — a new key is recorded in both", () => {
  const witnessed = new Set(LEDGER_HISTORICAL_KEYS);
  const unwitnessed = LABS_SETTING_KEY_LEDGER.filter(
    (key) => !witnessed.has(key)
  );

  assert.deepEqual(
    unwitnessed,
    [],
    `LABS_SETTING_KEY_LEDGER carries keys the independent witness does not: ${unwitnessed.join(", ")}. Add each to LEDGER_HISTORICAL_KEYS in this file. The witness is what survives a co-deletion of the registry entry and the ledger line, so a key that never reaches it is a key whose later removal nothing can detect.`
  );
  assert.equal(
    new Set(LEDGER_HISTORICAL_KEYS).size,
    LEDGER_HISTORICAL_KEYS.length,
    "LEDGER_HISTORICAL_KEYS must not contain duplicate keys"
  );
});

test("ISS-6523: a still-registered flag may not also be swept", () => {
  const liveKey = REGISTRY_KEYS[0];
  const violations = findLabsSettingKeyLedgerViolations({
    registryKeys: REGISTRY_KEYS,
    retiredKeys: [...RETIRED_LABS_SETTING_KEYS, liveKey],
    ledgerKeys: LABS_SETTING_KEY_LEDGER,
  });

  assert.deepEqual(
    violations.map((violation) => violation.kind),
    [LabsSettingKeyViolationKind.StillRegisteredButSwept]
  );
  assert.equal(violations[0].key, liveKey);
});

test("ISS-6523: a flag removed from the registry with no sweep entry is reported", () => {
  const retiredWithoutSweep = "tag-create-color";
  assert.ok(
    LABS_SETTING_KEY_LEDGER.includes(retiredWithoutSweep),
    "fixture key must be in the ledger for this counterfactual to mean anything"
  );

  const violations = findLabsSettingKeyLedgerViolations({
    registryKeys: REGISTRY_KEYS.filter((key) => key !== retiredWithoutSweep),
    retiredKeys: RETIRED_LABS_SETTING_KEYS,
    ledgerKeys: LABS_SETTING_KEY_LEDGER,
  });

  assert.deepEqual(
    violations.map((violation) => violation.key),
    [retiredWithoutSweep]
  );
  assert.equal(
    violations[0].kind,
    LabsSettingKeyViolationKind.SweepEntryMissing
  );
  assert.match(violations[0].remedy, SWEEP_ARRAY_PATTERN);
  assert.match(violations[0].remedy, LEDGER_MODULE_PATTERN);
  assert.match(violations[0].remedy, RETIRED_FIXTURE_KEY_PATTERN);
});

test("ISS-6523: adding the sweep entry clears the violation", () => {
  const retired = "tag-create-color";

  const violations = findLabsSettingKeyLedgerViolations({
    registryKeys: REGISTRY_KEYS.filter((key) => key !== retired),
    retiredKeys: [...RETIRED_LABS_SETTING_KEYS, retired],
    ledgerKeys: LABS_SETTING_KEY_LEDGER,
  });

  assert.deepEqual(violations, []);
});

test("ISS-6523: a newly registered flag missing from the ledger is reported", () => {
  const violations = findLabsSettingKeyLedgerViolations({
    registryKeys: [...REGISTRY_KEYS, "iss6523-unledgered-flag"],
    retiredKeys: RETIRED_LABS_SETTING_KEYS,
    ledgerKeys: LABS_SETTING_KEY_LEDGER,
  });

  assert.deepEqual(
    violations.map((violation) => violation.key),
    ["iss6523-unledgered-flag"]
  );
  assert.equal(
    violations[0].kind,
    LabsSettingKeyViolationKind.LedgerEntryMissing
  );
  assert.match(violations[0].remedy, LEDGER_ARRAY_PATTERN);
});

test("ISS-6523: a key that is both registered and swept is reported missing from the ledger ONCE", () => {
  const bothAndUnledgered = "iss6523-registered-and-swept-flag";

  const violations = findLabsSettingKeyLedgerViolations({
    registryKeys: [...REGISTRY_KEYS, bothAndUnledgered],
    retiredKeys: [...RETIRED_LABS_SETTING_KEYS, bothAndUnledgered],
    ledgerKeys: LABS_SETTING_KEY_LEDGER,
  });

  const ledgerEntryMissing = violations.filter(
    (violation) =>
      violation.kind === LabsSettingKeyViolationKind.LedgerEntryMissing
  );
  assert.deepEqual(
    ledgerEntryMissing.map((violation) => violation.key),
    [bothAndUnledgered],
    "one absent ledger entry is one violation, however many sources name the key"
  );
  assert.deepEqual(
    violations.map((violation) => violation.kind),
    [
      LabsSettingKeyViolationKind.LedgerEntryMissing,
      LabsSettingKeyViolationKind.StillRegisteredButSwept,
    ]
  );
});

test("ISS-6523: every swept key is deleted from an upgrading profile's persisted STORE", () => {
  const seed: Record<string, unknown> = {};
  for (const key of RETIRED_LABS_SETTING_KEYS) {
    seed[key] = false;
  }
  const store = makeFeatureFlagStore(seed);

  const all = store.getAll() as Record<string, unknown>;
  const bleeding = RETIRED_LABS_SETTING_KEYS.filter((key) => key in all);

  assert.deepEqual(
    bleeding,
    [],
    `Retired keys still reported by getAll(): ${bleeding.join(", ")}. removeRetiredKeys did not delete them from the persisted store.`
  );
});

test("ISS-6523: a stale key left in a persisted profile reddens the store assertion", () => {
  const unsweptKey: string = "iss6523-never-swept-residue";
  assert.ok(
    !RETIRED_LABS_SETTING_KEYS.some((key) => key === unsweptKey),
    "the fixture key must not be swept, or this proves nothing"
  );

  const store = makeFeatureFlagStore({ [unsweptKey]: false });
  const all = store.getAll() as Record<string, unknown>;

  assert.ok(
    unsweptKey in all,
    "an unswept persisted key must bleed through getAll() — if it does not, the sibling test cannot fail either"
  );
  assert.equal(all[unsweptKey], false);
});

test("ISS-8071: the registry membership witness is the sixth edit site, reconciled here", () => {
  const witnessed = new Set(REGISTRY_MEMBERSHIP_WITNESS);
  const unwitnessed = REGISTRY_KEYS.filter((key) => !witnessed.has(key));

  assert.deepEqual(
    unwitnessed,
    [],
    `Registered flags missing from REGISTRY_MEMBERSHIP_WITNESS: ${unwitnessed.join(", ")}. Add each to apps/desktop/test/feature-flags-registry-membership-witness.ts so a new registry entry cannot skip the hand-maintained witness.`
  );

  const registered = new Set(REGISTRY_KEYS);
  const stranded = REGISTRY_MEMBERSHIP_WITNESS.filter(
    (key) => !registered.has(key)
  );

  assert.deepEqual(
    stranded,
    [],
    `REGISTRY_MEMBERSHIP_WITNESS carries keys the registry does not: ${stranded.join(", ")}. A retirement removes the witness entry in the same change — the list is the pre-split membership minus retirements, not a frozen snapshot.`
  );
});
