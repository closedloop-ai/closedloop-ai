import {
  AgentComponentKind,
  type Harness,
} from "@repo/api/src/types/agent-component";

export const AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL =
  "desktop:db:agent-component-install-inspect" as const;

export const AGENT_COMPONENT_INSTALL_WRITE_CHANNEL =
  "desktop:db:agent-component-install" as const;

export const INSTALLABLE_AGENT_COMPONENT_KINDS = [
  AgentComponentKind.Skill,
  AgentComponentKind.Subagent,
  AgentComponentKind.Command,
] as const;

export type InstallableAgentComponentKind =
  (typeof INSTALLABLE_AGENT_COMPONENT_KINDS)[number];

export function isInstallableAgentComponentKind(
  kind: string
): kind is InstallableAgentComponentKind {
  return (INSTALLABLE_AGENT_COMPONENT_KINDS as readonly string[]).includes(
    kind
  );
}

export type AgentComponentInstallRevision = {
  kind: InstallableAgentComponentKind;
  componentKey: string;
  harness?: Harness;
  content: string;
  hash: string;
};

export const AgentComponentInstallDiskState = {
  Missing: "missing",
  Same: "same",
  Differs: "differs",
} as const;
export type AgentComponentInstallDiskState =
  (typeof AgentComponentInstallDiskState)[keyof typeof AgentComponentInstallDiskState];

export type AgentComponentInstallTarget = {
  path: string;
  scope: string | null;
  harness: Harness | null;
  projectPath: string | null;
  recorded: boolean;
  disk: AgentComponentInstallDiskState;
  diskHash: string | null;
  diskContent?: string;
};

export const AgentComponentInstallFailure = {
  Unavailable: "unavailable",
  InvalidRequest: "invalid_request",
  IncompleteRevision: "incomplete_revision",
  UnknownTarget: "unknown_target",
  UnsafeTarget: "unsafe_target",
  DiskChanged: "disk_changed",
  WriteFailed: "write_failed",
} as const;
export type AgentComponentInstallFailure =
  (typeof AgentComponentInstallFailure)[keyof typeof AgentComponentInstallFailure];

export type AgentComponentInstallInspectResult =
  | { ok: true; targets: AgentComponentInstallTarget[] }
  | { ok: false; reason: AgentComponentInstallFailure };

export type AgentComponentInstallWriteRequest =
  AgentComponentInstallRevision & {
    targetPath: string;
    expectedDiskHash: string | null;
  };

export type AgentComponentInstallWriteResult =
  | { ok: true; path: string }
  | { ok: false; reason: AgentComponentInstallFailure };
