import type { InstanceLockRecord } from "../../main/lifecycle/cross-process-instance-lock.js";
import type { DaemonAuthContext } from "../daemon-auth-context.js";
import type { DaemonLoginDeps } from "../daemon-login.js";
import type { DaemonExitCode, DaemonRestartWatch } from "../daemon-main.js";
import type { McpRegistrationDeps } from "../mcp/closedloop-mcp-registration.js";
import type { ServiceControl } from "../service/service-control.js";
import type { ServiceManager } from "../service/service-manager.js";
import type { SetupStep } from "./cli-setup-steps.js";

export const CliExitCode = {
  Success: 0,
  Failure: 1,
  Usage: 2,
  DaemonNotRunning: 4,
} as const;
export type CliExitCode = (typeof CliExitCode)[keyof typeof CliExitCode];

export type CliPrompt = (question: string) => Promise<string | null>;

export type CliContext = {
  out: (line: string) => void;
  err: (line: string) => void;
  resolveDataDir: () => string;
  openAuthContext: (dataDir: string) => DaemonAuthContext;
  resolveService: (dataDir: string) => ServiceManager | null;
  createControl: (dataDir: string) => ServiceControl;
  readLockHolder: () => InstanceLockRecord | null;
  prompt: CliPrompt | null;
  runDaemon: () => Promise<DaemonExitCode>;
  setupSteps: readonly SetupStep[];
  loginOverrides?: Partial<
    Pick<DaemonLoginDeps, "browserAvailable" | "openBrowser" | "fetchImpl">
  >;
  watchForRestart?: DaemonRestartWatch;
  /** Overrides for `mcp install` and `mcp status`'s host lookups, in tests. */
  mcpOverrides?: Partial<McpRegistrationDeps>;
};
