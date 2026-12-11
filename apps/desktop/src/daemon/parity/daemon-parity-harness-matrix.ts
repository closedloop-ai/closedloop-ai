import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { HOOK_TYPES } from "../../main/agent-monitor/agent-monitor-hooks-core.js";
import {
  SESSION_MESH_CLAUDE_HOOK_TYPES,
  SESSION_MESH_CLAUDE_WAKE_HOOK_TYPES,
  SESSION_MESH_GROK_HOOK_TYPES,
} from "../../main/session-mesh/session-mesh-hook-installer-core.js";
import { McpHarness } from "../mcp/closedloop-mcp-registration.js";
import { DaemonScenario } from "./daemon-parity-platforms.js";
import { DaemonParityTicket } from "./daemon-parity-tickets.js";

export const HarnessIntegration = {
  LiveCaptureHooks: "live-capture-hooks",
  MeshHooks: "mesh-hooks",
  MeshIdleWake: "mesh-idle-wake",
  MeshAppServerWake: "mesh-app-server-wake",
  MeshCommandPack: "mesh-command-pack",
  CodexOtelConfig: "codex-otel-config",
  McpRegistration: "mcp-registration",
} as const;
export type HarnessIntegration =
  (typeof HarnessIntegration)[keyof typeof HarnessIntegration];

export const FlagAuthority = {
  Central: "central",
  BuildTime: "build-time",
  UserPreference: "user-preference",
} as const;
export type FlagAuthority = (typeof FlagAuthority)[keyof typeof FlagAuthority];

export const DaemonWiring = {
  Wired: "wired",
  NotWired: "not-wired",
} as const;
export type DaemonWiring = (typeof DaemonWiring)[keyof typeof DaemonWiring];

export const IntegrationOutcome = {
  Absent: "absent",
  Unsupported: "unsupported",
  UnknownVersion: "unknown-version",
  Failed: "failed",
} as const;
export type IntegrationOutcome =
  (typeof IntegrationOutcome)[keyof typeof IntegrationOutcome];

export type DaemonHarnessRow = {
  id: string;
  harness: string;
  integration: HarnessIntegration;
  events: readonly string[];
  supportedVersions: { min: string; major: number } | null;
  detection: string;
  flags: readonly { key: string; authority: FlagAuthority }[];
  daemonWiring: DaemonWiring;
  outcomes: Record<IntegrationOutcome, string>;
  owner: DaemonParityTicket;
  verification: DaemonScenario;
  sources: readonly string[];
};

const NO_VERSION_POLICY = "No version policy at HEAD";
const MESH_PROBE =
  "<binary> --version through the login-shell PATH, 2000 ms timeout";
const MESH_RECONCILE_FAILED =
  "Reconcile throws: the setup Session Mesh step fails and setup stops; daemon boot reconcile logs a warning";
const MESH_SOURCES = [
  "apps/desktop/src/main/session-mesh/session-mesh-harness-support.ts",
  "apps/desktop/src/main/session-mesh/session-mesh-hook-installer-core.ts",
  "apps/desktop/src/main/session-mesh/session-mesh-frozen-hook.ts",
  "apps/desktop/src/main/session-mesh/session-mesh-hook-reconcile.ts",
  "apps/desktop/src/daemon/cli/cli-session-mesh-step.ts",
  "apps/desktop/src/daemon/daemon-root.ts",
] as const;

const APP_SERVER_WAKE_OUTCOMES: Record<IntegrationOutcome, string> = {
  [IntegrationOutcome.Absent]:
    "Binary not resolved or socket missing: no wake target, so the wake send returns false",
  [IntegrationOutcome.Unsupported]:
    "Version below the minimum or on another major: no wake target, same as absent",
  [IntegrationOutcome.UnknownVersion]:
    "Unparseable --version output fails the gate: no wake target (not distinguished at HEAD)",
  [IntegrationOutcome.Failed]:
    "A --version read error returns no wake target (not distinguished at HEAD)",
};

function frozenMeshOutcomes(
  versionGate: string,
  major: number
): Record<IntegrationOutcome, string> {
  return {
    [IntegrationOutcome.Absent]:
      "Binary not resolved: support undefined; owned entries keep a refreshed hook script, nothing new is installed",
    [IntegrationOutcome.Unsupported]: `Version below ${versionGate} or on a major other than ${major}: owned entries uninstalled and the hook script removed`,
    [IntegrationOutcome.UnknownVersion]:
      "Unparseable --version output: support undefined, handled exactly like absent (not distinguished at HEAD)",
    [IntegrationOutcome.Failed]: MESH_RECONCILE_FAILED,
  };
}

function commandPackRow(
  harness: SessionMeshHarness,
  extra: Pick<DaemonHarnessRow, "detection" | "flags" | "outcomes">
): DaemonHarnessRow {
  return {
    id: `${harness}.mesh-command-pack`,
    harness,
    integration: HarnessIntegration.MeshCommandPack,
    events: [],
    supportedVersions: null,
    daemonWiring: DaemonWiring.Wired,
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityMeshMcp,
    sources: [
      "apps/desktop/src/main/session-mesh/session-mesh-command-pack.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-hook-reconcile.ts",
      "packages/api/src/types/session-mesh-local.ts",
    ],
    ...extra,
  };
}

function mcpRow(harness: McpHarness, via: string): DaemonHarnessRow {
  return {
    id: `${harness}.mcp-registration`,
    harness,
    integration: HarnessIntegration.McpRegistration,
    events: [],
    supportedVersions: null,
    detection: via,
    flags: [],
    daemonWiring: DaemonWiring.Wired,
    outcomes: {
      [IntegrationOutcome.Absent]:
        "CLI or home not found: not_installed, reported by closedloop mcp status",
      [IntegrationOutcome.Unsupported]: NO_VERSION_POLICY,
      [IntegrationOutcome.UnknownVersion]: NO_VERSION_POLICY,
      [IntegrationOutcome.Failed]:
        "failed with the harness stderr or system error; every harness is attempted and the setup step fails after all ran",
    },
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityMeshMcp,
    sources: [
      "apps/desktop/src/daemon/mcp/closedloop-mcp-registration.ts",
      "apps/desktop/src/daemon/mcp/mcp-json-config.ts",
      "apps/desktop/src/daemon/cli/cli-mcp.ts",
      "apps/desktop/src/daemon/cli/cli-setup-steps.ts",
    ],
  };
}

export const DAEMON_HARNESS_MATRIX: readonly DaemonHarnessRow[] = [
  {
    id: "claude.live-capture-hooks",
    harness: SessionMeshHarness.Claude,
    integration: HarnessIntegration.LiveCaptureHooks,
    events: HOOK_TYPES,
    supportedVersions: null,
    detection: "none; writes CLAUDE_HOME/settings.json directly",
    flags: [
      { key: "CLAUDE_LIVE_HOOK_ENABLED", authority: FlagAuthority.BuildTime },
      {
        key: "agent-monitor-hooks.enabled",
        authority: FlagAuthority.UserPreference,
      },
    ],
    daemonWiring: DaemonWiring.NotWired,
    outcomes: {
      [IntegrationOutcome.Absent]:
        "No harness detection; with the build constant false the setter and boot write nothing but the uninstall",
      [IntegrationOutcome.Unsupported]: NO_VERSION_POLICY,
      [IntegrationOutcome.UnknownVersion]: NO_VERSION_POLICY,
      [IntegrationOutcome.Failed]:
        "Install or uninstall throws: the setter returns ok:false with the message; boot repair reports onBootRepairError",
    },
    owner: DaemonParityTicket.ClaudeHookLifecycle,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: [
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks-core.ts",
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks.ts",
      "apps/desktop/src/main/agent-monitor/claude-live-hook-flag.ts",
      "apps/desktop/src/main/app.ts",
    ],
  },
  {
    id: "claude.mesh-hooks",
    harness: SessionMeshHarness.Claude,
    integration: HarnessIntegration.MeshHooks,
    events: SESSION_MESH_CLAUDE_HOOK_TYPES,
    supportedVersions: { min: "2.1.267", major: 2 },
    detection: MESH_PROBE,
    flags: [],
    daemonWiring: DaemonWiring.Wired,
    outcomes: frozenMeshOutcomes("2.1.267", 2),
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: MESH_SOURCES,
  },
  {
    id: "claude.mesh-idle-wake",
    harness: SessionMeshHarness.Claude,
    integration: HarnessIntegration.MeshIdleWake,
    events: SESSION_MESH_CLAUDE_WAKE_HOOK_TYPES,
    supportedVersions: { min: "2.1.319", major: 2 },
    detection: MESH_PROBE,
    flags: [],
    daemonWiring: DaemonWiring.Wired,
    outcomes: {
      [IntegrationOutcome.Absent]:
        "Support undefined: wake entries are kept only where owned wake entries already exist",
      [IntegrationOutcome.Unsupported]:
        "Claude supported but below 2.1.319 or on a major other than 2: owned CwdChanged/FileChanged entries removed",
      [IntegrationOutcome.UnknownVersion]:
        "Handled exactly like absent (not distinguished at HEAD)",
      [IntegrationOutcome.Failed]: MESH_RECONCILE_FAILED,
    },
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: MESH_SOURCES,
  },
  {
    id: "codex.mesh-hooks",
    harness: SessionMeshHarness.Codex,
    integration: HarnessIntegration.MeshHooks,
    events: SESSION_MESH_CLAUDE_HOOK_TYPES,
    supportedVersions: { min: "0.156.1", major: 0 },
    detection: MESH_PROBE,
    flags: [],
    daemonWiring: DaemonWiring.Wired,
    outcomes: frozenMeshOutcomes("0.156.1", 0),
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: MESH_SOURCES,
  },
  {
    id: "grok.mesh-hooks",
    harness: SessionMeshHarness.Grok,
    integration: HarnessIntegration.MeshHooks,
    events: SESSION_MESH_GROK_HOOK_TYPES,
    supportedVersions: { min: "1.0.70", major: 1 },
    detection: `${MESH_PROBE}; probed only while the central flag is on`,
    flags: [
      {
        key: GROK_SESSION_COLLECTION_FLAG_KEY,
        authority: FlagAuthority.Central,
      },
    ],
    daemonWiring: DaemonWiring.Wired,
    outcomes: {
      [IntegrationOutcome.Absent]:
        "Flag on, binary not resolved: support undefined, the hooks file is left unchanged; flag off with a delivered assignment: owned entries removed",
      [IntegrationOutcome.Unsupported]:
        "Version below 1.0.70 or on a major other than 1: owned entries removed and an emptied hooks file deleted",
      [IntegrationOutcome.UnknownVersion]:
        "Handled exactly like absent (not distinguished at HEAD)",
      [IntegrationOutcome.Failed]: MESH_RECONCILE_FAILED,
    },
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: [
      ...MESH_SOURCES,
      "apps/desktop/src/main/settings/grok-collection-flag.ts",
    ],
  },
  {
    id: "codex.mesh-app-server-wake",
    harness: SessionMeshHarness.Codex,
    integration: HarnessIntegration.MeshAppServerWake,
    events: [],
    supportedVersions: { min: "0.167.2", major: 0 },
    detection:
      "codex --version through the login-shell PATH (2000 ms timeout) plus an existing CODEX_HOME/app-server-control/app-server-control.sock; target cached 10 min, a missing target 30 s",
    flags: [],
    daemonWiring: DaemonWiring.Wired,
    outcomes: APP_SERVER_WAKE_OUTCOMES,
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: [
      "apps/desktop/src/main/session-mesh/session-mesh-codex-wake.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-wake.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-runtime.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-composition.ts",
    ],
  },
  {
    id: "grok.mesh-app-server-wake",
    harness: SessionMeshHarness.Grok,
    integration: HarnessIntegration.MeshAppServerWake,
    events: [],
    supportedVersions: { min: "1.0.70", major: 1 },
    detection:
      "grok --version through the login-shell PATH plus an existing GROK_HOME/leader.sock; only while the central flag is on",
    flags: [
      {
        key: GROK_SESSION_COLLECTION_FLAG_KEY,
        authority: FlagAuthority.Central,
      },
    ],
    daemonWiring: DaemonWiring.Wired,
    outcomes: APP_SERVER_WAKE_OUTCOMES,
    owner: DaemonParityTicket.ParityQualification,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: [
      "apps/desktop/src/main/session-mesh/session-mesh-grok-wake.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-wake.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-runtime.ts",
      "apps/desktop/src/main/settings/grok-collection-flag.ts",
    ],
  },
  {
    id: "codex.otel-config",
    harness: SessionMeshHarness.Codex,
    integration: HarnessIntegration.CodexOtelConfig,
    events: [],
    supportedVersions: null,
    detection:
      "none; written only when a receiver state is passed. Desktop passes a getOtlpReceiverState() snapshot; daemon setup and boot pass null",
    flags: [],
    daemonWiring: DaemonWiring.NotWired,
    outcomes: {
      [IntegrationOutcome.Absent]:
        "No Codex detection; the owned block is written to CODEX_HOME/config.toml whenever a receiver state is passed",
      [IntegrationOutcome.Unsupported]: NO_VERSION_POLICY,
      [IntegrationOutcome.UnknownVersion]: NO_VERSION_POLICY,
      [IntegrationOutcome.Failed]:
        "Config errors surface as warnings the reconcile logs; on Desktop the Agent Monitor uninstall that boot runs while the live-hook constant is false also removes the owned block, so two writers touch it",
    },
    owner: DaemonParityTicket.CodexOtelReconcile,
    verification: DaemonScenario.ParityHarnessEvents,
    sources: [
      "apps/desktop/src/main/telemetry/codex-otel-config-core.ts",
      "apps/desktop/src/main/telemetry/otlp-receiver-state.ts",
      "apps/desktop/src/main/session-mesh/session-mesh-hook-installer.ts",
      "apps/desktop/src/main/agent-monitor/agent-monitor-hooks.ts",
      "apps/desktop/src/daemon/daemon-root.ts",
      "apps/desktop/src/daemon/cli/cli-session-mesh-step.ts",
    ],
  },
  commandPackRow(SessionMeshHarness.Claude, {
    detection: "none; installed into the harness home's skills directory",
    flags: [],
    outcomes: commandPackOutcomes(),
  }),
  commandPackRow(SessionMeshHarness.Codex, {
    detection: "none; installed into the harness home's skills directory",
    flags: [],
    outcomes: commandPackOutcomes(),
  }),
  commandPackRow(SessionMeshHarness.Grok, {
    detection: "follows grok.mesh-hooks support",
    flags: [
      {
        key: GROK_SESSION_COLLECTION_FLAG_KEY,
        authority: FlagAuthority.Central,
      },
    ],
    outcomes: {
      [IntegrationOutcome.Absent]: "Support undefined: pack left unchanged",
      [IntegrationOutcome.Unsupported]: "Support false: pack removed",
      [IntegrationOutcome.UnknownVersion]:
        "Handled exactly like absent (not distinguished at HEAD)",
      [IntegrationOutcome.Failed]:
        "A user-owned SKILL.md or write error is logged as command pack unavailable; reconcile continues",
    },
  }),
  mcpRow(McpHarness.Claude, "claude CLI resolved on the host; claude mcp add"),
  mcpRow(
    McpHarness.Codex,
    "codex CLI resolved on the host; interactive codex mcp add"
  ),
  mcpRow(McpHarness.Cursor, "Cursor home present; JSON config merge"),
  mcpRow(McpHarness.OpenCode, "OpenCode data home present; JSON config merge"),
  mcpRow(McpHarness.CopilotCli, "Copilot CLI home present; JSON config merge"),
];

function commandPackOutcomes(): Record<IntegrationOutcome, string> {
  return {
    [IntegrationOutcome.Absent]:
      "No presence check: the pack is written to the default harness home",
    [IntegrationOutcome.Unsupported]: NO_VERSION_POLICY,
    [IntegrationOutcome.UnknownVersion]: NO_VERSION_POLICY,
    [IntegrationOutcome.Failed]:
      "A user-owned SKILL.md or write error is logged as command pack unavailable; reconcile continues",
  };
}
