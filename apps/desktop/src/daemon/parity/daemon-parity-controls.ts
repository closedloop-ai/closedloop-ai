import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import type { FlagKey } from "../../shared/feature-flags.js";
import {
  DESKTOP_COLLECT_CLAUDE_ENABLED_FEATURE_FLAG_KEY,
  DESKTOP_COLLECT_COPILOT_ENABLED_FEATURE_FLAG_KEY,
  DESKTOP_COLLECT_CURSOR_ENABLED_FEATURE_FLAG_KEY,
  DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY,
} from "../../shared/feature-flags-collection.js";
import { DaemonScenario } from "./daemon-parity-platforms.js";
import { Prd869Section } from "./daemon-parity-requirements.js";
import {
  DaemonParityOpenQuestionId,
  DaemonParityTicket,
} from "./daemon-parity-tickets.js";

export const ControlClassification = {
  Applicable: "applicable",
  VisualOnly: "visual-only",
  Retired: "retired",
  Unclassified: "unclassified",
} as const;
export type ControlClassification =
  (typeof ControlClassification)[keyof typeof ControlClassification];

export const DaemonInterfaceState = {
  Existing: "existing",
  Partial: "partial",
  Missing: "missing",
  NotApplicable: "not-applicable",
} as const;
export type DaemonInterfaceState =
  (typeof DaemonInterfaceState)[keyof typeof DaemonInterfaceState];

export type DaemonParityControl = {
  id: string;
  classification: ControlClassification;
  desktopSurface: string;
  settingKey: FlagKey | null;
  canonicalMutation: string;
  effectiveStatus: string;
  sideEffects: string;
  daemonInterface: string;
  daemonInterfaceState: DaemonInterfaceState;
  owner: DaemonParityTicket;
  verification: DaemonScenario | null;
  prdReason: { section: Prd869Section; quote: string } | null;
  openQuestion: DaemonParityOpenQuestionId | null;
  centralGates?: readonly string[];
  sources: readonly string[];
};

const RENDERER = "apps/desktop/src/renderer/components/settings";
const VISUAL_ONLY_REASON = {
  section: Prd869Section.OutcomeAndProductContract,
  quote: "It does not imply recreating every Electron window in a terminal.",
} as const;

function collectionControl(
  harness: string,
  settingKey: FlagKey,
  extra: Partial<
    Pick<DaemonParityControl, "effectiveStatus" | "centralGates">
  > & { sources?: readonly string[] } = {}
): DaemonParityControl {
  const { sources: extraSources = [], ...overrides } = extra;
  return {
    id: `collect-${harness}`,
    classification: ControlClassification.Applicable,
    desktopSurface: `${RENDERER}/data-collection-card.tsx`,
    settingKey,
    canonicalMutation: `SettingsStore.setFlag("${settingKey}") through the settings IPC update handler`,
    effectiveStatus:
      "SettingsStore.getCollectorEnabledState(); the flag definition declares requiresRestart and no env override",
    sideEffects:
      "CollectorManager treats the harness as disabled in collection-mode, so neither watcher nor hook ingests it",
    daemonInterface:
      "none; the daemon reads the same key from its own SettingsStore",
    daemonInterfaceState: DaemonInterfaceState.Missing,
    owner: DaemonParityTicket.LocalControls,
    verification: DaemonScenario.ParityLocalControls,
    prdReason: null,
    openQuestion: null,
    sources: [
      "apps/desktop/src/shared/feature-flags-collection.ts",
      "apps/desktop/src/main/settings/settings-store.ts",
      "apps/desktop/src/main/ipc/settings-ipc.ts",
      "apps/desktop/src/main/dashboard/agent-capture-host-options.ts",
      "apps/desktop/src/main/collectors/engine/collection-mode.ts",
      ...extraSources,
    ],
    ...overrides,
  };
}

export const DAEMON_PARITY_CONTROLS: readonly DaemonParityControl[] = [
  {
    id: "live-capture-hooks",
    classification: ControlClassification.Applicable,
    desktopSurface: `${RENDERER}/relay-gateway-tab.tsx`,
    settingKey: null,
    canonicalMutation:
      "setAgentMonitorHooksEnabled through the agent-monitor IPC handler; persists enabled in the agent-monitor-hooks store",
    effectiveStatus:
      "isAgentMonitorHooksEnabled() = CLAUDE_LIVE_HOOK_ENABLED && stored enabled; false at HEAD because the build constant is false",
    sideEffects:
      "When the build constant is true: installs or removes the Claude hook entries and the owned Codex OTel block, then restarts collectors; at HEAD the setter returns enabled:false and boot uninstalls owned entries",
    daemonInterface: "none",
    daemonInterfaceState: DaemonInterfaceState.Missing,
    owner: DaemonParityTicket.LocalControls,
    verification: DaemonScenario.ParityLocalControls,
    prdReason: null,
    openQuestion: DaemonParityOpenQuestionId.LiveCaptureHooks,
    sources: [
      "apps/desktop/src/main/ipc/agent-monitor-ipc.ts",
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks.ts",
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks-core.ts",
      "apps/desktop/src/main/agent-monitor/claude-live-hook-flag.ts",
    ],
  },
  collectionControl("claude", DESKTOP_COLLECT_CLAUDE_ENABLED_FEATURE_FLAG_KEY),
  collectionControl("cursor", DESKTOP_COLLECT_CURSOR_ENABLED_FEATURE_FLAG_KEY),
  collectionControl(
    "copilot",
    DESKTOP_COLLECT_COPILOT_ENABLED_FEATURE_FLAG_KEY
  ),
  collectionControl("grok", DESKTOP_COLLECT_GROK_ENABLED_FEATURE_FLAG_KEY, {
    effectiveStatus:
      "Collected only while SettingsStore.getCollectorEnabledState().grok AND isGrokSessionCollectionEnabled() (the central assignment, read in grok-collection-flag.ts) are both true; with the assignment off the Grok collector's watchRoots and listSources and harnessScanRoots return []. The flag definition declares requiresRestart and no env override",
    centralGates: [GROK_SESSION_COLLECTION_FLAG_KEY],
    sources: [
      "apps/desktop/src/main/settings/grok-collection-flag.ts",
      "apps/desktop/src/main/collectors/grok/grok-collector.ts",
      "apps/desktop/src/main/collectors/engine/harness-scan-roots.ts",
    ],
  }),
  {
    id: "data-sync-level",
    classification: ControlClassification.Applicable,
    desktopSurface: `${RENDERER}/data-sync-tab.tsx`,
    settingKey: null,
    canonicalMutation:
      "applySyncConsent through the onboarding SetDataSyncLevel IPC handler; SettingsStore.setDataSyncLevel derives cloudConnectionEnabled, transcriptSyncEnabled and the observability tier",
    effectiveStatus:
      "SettingsStore.getDataSyncLevel() reconciled with the live flags; daemon status reports consent.dataSyncLevel and syncConsentRecorded",
    sideEffects:
      "Live lane gates update; Full alone enables transcript sync; Off disables the cloud connection; Redacted maps to metadata",
    daemonInterface:
      "closedloop consent -> record-consent control command -> lanes.applyConsent(level)",
    daemonInterfaceState: DaemonInterfaceState.Existing,
    owner: DaemonParityTicket.PrivacyQualification,
    verification: DaemonScenario.PrivacyLevelTransitions,
    prdReason: null,
    openQuestion: null,
    sources: [
      "apps/desktop/src/main/ipc/onboarding-ipc.ts",
      "apps/desktop/src/main/ipc/sync-consent-apply.ts",
      "apps/desktop/src/shared/data-sync-level.ts",
      "apps/desktop/src/daemon/cli/cli-consent.ts",
      "apps/desktop/src/daemon/daemon-control-handlers.ts",
      "apps/desktop/src/daemon/daemon-cloud.ts",
    ],
  },
  {
    id: "pause-resume",
    classification: ControlClassification.Applicable,
    desktopSurface: "apps/desktop/src/main/ipc/agent-monitor-ipc.ts",
    settingKey: null,
    canonicalMutation:
      "Desktop: SetAgentMonitorImportPaused IPC -> runtime.setImportPaused (no mounted renderer caller found at HEAD); daemon: pause/resume control commands",
    effectiveStatus: "daemon status capture.importPaused",
    sideEffects:
      "Daemon pause also holds collection, disables the cloud connection and writes the pause marker; daemon restart and successful login clear it",
    daemonInterface: "closedloop pause / closedloop resume",
    daemonInterfaceState: DaemonInterfaceState.Existing,
    owner: DaemonParityTicket.LifecycleQualification,
    verification: DaemonScenario.LifecyclePauseResume,
    prdReason: null,
    openQuestion: null,
    sources: [
      "apps/desktop/src/main/ipc/desktop-ipc-registration.ts",
      "apps/desktop/src/daemon/cli/cli-run.ts",
      "apps/desktop/src/daemon/daemon-control-handlers.ts",
      "apps/desktop/src/daemon/daemon-pause-marker.ts",
      "apps/desktop/src/daemon/daemon-root.ts",
    ],
  },
  {
    id: "cloud-connection",
    classification: ControlClassification.Applicable,
    desktopSurface: `${RENDERER}/relay-gateway-tab.tsx`,
    settingKey: "cloudConnectionEnabled",
    canonicalMutation:
      "setCloudConnectionEnabled (shared settings mutation) through the cloud-control IPC handler",
    effectiveStatus:
      "SettingsStore.getCloudConnectionEnabled(); daemon status cloud.enabled and cloud.state",
    sideEffects:
      "Records the flag, then runs the host's stop/forgetIdentity/applyDisabledState or applyIdleState/restart deps; the persisted data sync level is reconciled against it",
    daemonInterface:
      "no dedicated command; closedloop consent (Off) and closedloop pause both turn the connection off",
    daemonInterfaceState: DaemonInterfaceState.Partial,
    owner: DaemonParityTicket.LocalControls,
    verification: DaemonScenario.ParityLocalControls,
    prdReason: null,
    openQuestion: null,
    sources: [
      "apps/desktop/src/main/ipc/cloud-control-ipc.ts",
      "apps/desktop/src/main/settings/set-cloud-connection-enabled.ts",
      "apps/desktop/src/daemon/daemon-cloud.ts",
      "apps/desktop/src/daemon/daemon-status.ts",
    ],
  },
  {
    id: "connection-status-display",
    classification: ControlClassification.VisualOnly,
    desktopSurface: `${RENDERER}/connection-status-section.tsx`,
    settingKey: null,
    canonicalMutation: "none (read-only)",
    effectiveStatus: "daemon status cloud and lanes",
    sideEffects: "none",
    daemonInterface: "closedloop status",
    daemonInterfaceState: DaemonInterfaceState.NotApplicable,
    owner: DaemonParityTicket.SetupReadiness,
    verification: null,
    prdReason: VISUAL_ONLY_REASON,
    openQuestion: null,
    sources: ["apps/desktop/src/daemon/cli/cli-status.ts"],
  },
  {
    id: "relay-configuration-display",
    classification: ControlClassification.VisualOnly,
    desktopSurface: `${RENDERER}/relay-gateway-tab.tsx`,
    settingKey: null,
    canonicalMutation: "none (read-only compute target and API origin rows)",
    effectiveStatus: "daemon status cloud.computeTargetId",
    sideEffects: "none",
    daemonInterface: "closedloop status",
    daemonInterfaceState: DaemonInterfaceState.NotApplicable,
    owner: DaemonParityTicket.SetupReadiness,
    verification: null,
    prdReason: VISUAL_ONLY_REASON,
    openQuestion: null,
    sources: ["apps/desktop/src/daemon/daemon-control-protocol.ts"],
  },
  {
    id: "auth-mode-display",
    classification: ControlClassification.VisualOnly,
    desktopSurface: `${RENDERER}/security-tab.tsx`,
    settingKey: null,
    canonicalMutation: "none (read-only)",
    effectiveStatus: "daemon status signIn",
    sideEffects: "none",
    daemonInterface: "closedloop status",
    daemonInterfaceState: DaemonInterfaceState.NotApplicable,
    owner: DaemonParityTicket.SetupReadiness,
    verification: null,
    prdReason: VISUAL_ONLY_REASON,
    openQuestion: null,
    sources: ["apps/desktop/src/daemon/daemon-sign-in-status.ts"],
  },
  {
    id: "sandbox-base-directory",
    classification: ControlClassification.Retired,
    desktopSurface: `${RENDERER}/gateway-profile-sandbox-field.tsx`,
    settingKey: null,
    canonicalMutation:
      "SettingsStore.setSandboxBaseDirectory / saved-config sandboxBaseDirectory",
    effectiveStatus:
      "read only by isDesktopSetupComplete; buildAllowedDirectories has no production caller at HEAD",
    sideEffects: "none on capture, sync, Mesh or MCP",
    daemonInterface: "none",
    daemonInterfaceState: DaemonInterfaceState.NotApplicable,
    owner: DaemonParityTicket.ReleaseRecord,
    verification: null,
    prdReason: {
      section: Prd869Section.OutcomeAndProductContract,
      quote: "gateway command execution is not part of parity",
    },
    openQuestion: null,
    sources: [
      "apps/desktop/src/shared/sandbox-policy.ts",
      "apps/desktop/src/main/settings/saved-config.ts",
      "apps/desktop/src/server/router.ts",
    ],
  },
  {
    id: "api-key",
    classification: ControlClassification.Unclassified,
    desktopSurface: `${RENDERER}/security-tab.tsx`,
    settingKey: null,
    canonicalMutation:
      "apiKeyStore.setApiKey / clearApiKey through the api-key IPC handler",
    effectiveStatus: "getApiKeyStatus",
    sideEffects: "capture host options read getApiKey",
    daemonInterface: "none",
    daemonInterfaceState: DaemonInterfaceState.Missing,
    owner: DaemonParityTicket.LocalControls,
    verification: null,
    prdReason: null,
    openQuestion: DaemonParityOpenQuestionId.PrdSilentControls,
    sources: [
      "apps/desktop/src/main/ipc/api-key-ipc.ts",
      "apps/desktop/src/main/dashboard/agent-capture-host-options.ts",
    ],
  },
  {
    id: "origin-profiles",
    classification: ControlClassification.Unclassified,
    desktopSurface: `${RENDERER}/gateway-profiles-card.tsx`,
    settingKey: null,
    canonicalMutation:
      "SettingsStore.saveConfig / applyConfig / renameConfig / deleteConfig",
    effectiveStatus: "SettingsStore.getApiOrigin() and getWebAppOrigin()",
    sideEffects: "switches the API and web origins the session and sync use",
    daemonInterface:
      "none; daemon-auth-context resolves origins from the daemon SettingsStore",
    daemonInterfaceState: DaemonInterfaceState.Missing,
    owner: DaemonParityTicket.LocalControls,
    verification: null,
    prdReason: null,
    openQuestion: DaemonParityOpenQuestionId.PrdSilentControls,
    sources: [
      "apps/desktop/src/main/settings/settings-store.ts",
      "apps/desktop/src/main/ipc/profile-config-ipc.ts",
      "apps/desktop/src/daemon/daemon-auth-context.ts",
    ],
  },
  {
    id: "binary-path-overrides",
    classification: ControlClassification.Unclassified,
    desktopSurface: `${RENDERER}/binary-paths-tab.tsx`,
    settingKey: null,
    canonicalMutation:
      "SettingsStore.patchBinaryPaths through the binary-paths IPC handler",
    effectiveStatus:
      "Desktop app.ts configures the resolver from SettingsStore.getBinaryPaths(); the daemon never configures it",
    sideEffects: "changes which harness CLI path Desktop resolves",
    daemonInterface: "none",
    daemonInterfaceState: DaemonInterfaceState.Missing,
    owner: DaemonParityTicket.LocalControls,
    verification: null,
    prdReason: null,
    openQuestion: DaemonParityOpenQuestionId.PrdSilentControls,
    sources: [
      "apps/desktop/src/main/ipc/binary-paths-ipc.ts",
      "apps/desktop/src/main/settings/binary-paths.ts",
      "apps/desktop/src/server/shell-path.ts",
    ],
  },
];
