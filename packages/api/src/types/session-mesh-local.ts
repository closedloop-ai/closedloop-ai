import path from "node:path";
import { z } from "zod";
import type { SessionMeshHarness } from "./session-mesh-harness.ts";

export const SessionMeshCommandOperation = {
  List: "list",
  Fetch: "fetch",
  Publish: "publish",
  Reply: "reply",
  Ack: "ack",
  Hold: "hold",
  Dismiss: "dismiss",
  Mute: "mute",
  Refuse: "refuse",
  Subscribe: "subscribe",
  Unsubscribe: "unsubscribe",
  Context: "context",
  Feedback: "feedback",
  Avoidance: "avoidance",
  Claims: "claims",
  Withdraw: "withdraw",
  Status: "status",
  Wake: "wake",
} as const;
export type SessionMeshCommandOperation =
  (typeof SessionMeshCommandOperation)[keyof typeof SessionMeshCommandOperation];
export const SESSION_MESH_COMMAND_OPERATIONS: readonly SessionMeshCommandOperation[] =
  Object.values(SessionMeshCommandOperation);

export const SESSION_MESH_DIRECTORY_NAME = "session-mesh";
export const SESSION_MESH_HANDLER_FILENAME = "session-mesh-hook-handler.js";
export const SESSION_MESH_RUNTIME_MARKER = "active-runtime";
export const SESSION_MESH_TOOL_FILENAME = "closedloop-mesh.cjs";
export const SESSION_MESH_CAPABILITIES_FILENAME = "mesh-capabilities.json";
export const SESSION_MESH_CAPABILITIES_SCHEMA_VERSION = 1;

export const SessionMeshCommandPrincipal = {
  Person: "person",
} as const;
export type SessionMeshCommandPrincipal =
  (typeof SessionMeshCommandPrincipal)[keyof typeof SessionMeshCommandPrincipal];

const SESSION_MESH_PERSON_AGENT_ID_PREFIX = "person:";

export function sessionMeshPersonAgentId(identity: {
  userId: string;
  computeTargetId: string;
}): string {
  return `${SESSION_MESH_PERSON_AGENT_ID_PREFIX}${identity.userId}:${identity.computeTargetId}`;
}

export function isSessionMeshPersonAgentId(agentId: string): boolean {
  return agentId.startsWith(SESSION_MESH_PERSON_AGENT_ID_PREFIX);
}

export function isAnotherUsersPersonAgentId(
  agentId: string,
  userId: string
): boolean {
  return (
    agentId.startsWith(SESSION_MESH_PERSON_AGENT_ID_PREFIX) &&
    !agentId.startsWith(`${SESSION_MESH_PERSON_AGENT_ID_PREFIX}${userId}:`)
  );
}

export const sessionMeshCapabilitiesValidator = z.object({
  schemaVersion: z.number().int().positive(),
  appVersion: z.string().min(1).optional(),
  operations: z.array(z.string()),
  principals: z.array(z.string()).default([]),
});
export type SessionMeshCapabilities = z.infer<
  typeof sessionMeshCapabilitiesValidator
>;

export const DAEMON_HOME_ENV = "CLOSEDLOOP_DAEMON_HOME";

const MACOS_DAEMON_DIR_NAME = "ClosedLoop Daemon";
const LINUX_DAEMON_DIR_NAME = "closedloop-daemon";

const DESKTOP_USER_DATA_DIR_NAMES = ["Closedloop", "ClosedLoop"] as const;

export type DaemonPathsInput = {
  platform: NodeJS.Platform;
  homeDir: string;
  env: Readonly<Record<string, string | undefined>>;
};

export function desktopUserDataDirs(input: DaemonPathsInput): string[] {
  const appData =
    input.platform === "darwin"
      ? path.join(input.homeDir, "Library", "Application Support")
      : (absoluteEnv(input.env.XDG_CONFIG_HOME) ??
        path.join(input.homeDir, ".config"));
  return DESKTOP_USER_DATA_DIR_NAMES.map((name) => path.join(appData, name));
}

export const DaemonHomeCandidateKind = {
  Home: "home",
  Relative: "relative",
} as const;

export function daemonHomeCandidate(
  input: DaemonPathsInput
):
  | { kind: typeof DaemonHomeCandidateKind.Home; home: string }
  | { kind: typeof DaemonHomeCandidateKind.Relative; override: string } {
  const override = input.env[DAEMON_HOME_ENV];
  if (override !== undefined && override !== "") {
    return path.isAbsolute(override)
      ? { kind: DaemonHomeCandidateKind.Home, home: path.resolve(override) }
      : { kind: DaemonHomeCandidateKind.Relative, override };
  }
  if (input.platform === "darwin") {
    return {
      kind: DaemonHomeCandidateKind.Home,
      home: path.join(
        input.homeDir,
        "Library",
        "Application Support",
        MACOS_DAEMON_DIR_NAME
      ),
    };
  }
  const dataHome =
    absoluteEnv(input.env.XDG_DATA_HOME) ??
    path.join(input.homeDir, ".local", "share");
  return {
    kind: DaemonHomeCandidateKind.Home,
    home: path.join(dataHome, LINUX_DAEMON_DIR_NAME),
  };
}

function absoluteEnv(value: string | undefined): string | undefined {
  return value !== undefined && path.isAbsolute(value) ? value : undefined;
}

export const SESSION_MESH_HANDLER_TIMEOUT_ERRORS: readonly string[] = [
  "Desktop Mesh listener timed out",
  "Desktop Mesh hook deadline reached",
];

export const SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR =
  "Desktop Mesh listener is unavailable";

export const SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS: readonly string[] = [
  "Desktop Mesh response interrupted",
  "Invalid Desktop response",
];
export const SESSION_MESH_HANDLER_NO_TOKEN_ERROR =
  "Desktop Mesh is unavailable: no local installation token";

export function sessionMeshShellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

export function sessionMeshToolCommand(
  execPath: string,
  tool: string,
  harness: SessionMeshHarness
): string {
  return `ELECTRON_RUN_AS_NODE=1 ${sessionMeshShellQuote(execPath)} ${sessionMeshShellQuote(tool)} --harness ${harness}`;
}
