import type { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  DATA_SYNC_LEVEL_COPY,
  SYNC_LEVEL_GROUP_LABEL,
} from "@repo/app/shared/lib/data-sync-copy";

export const CLI_COPY = {
  usage: "Usage: closedloop <command> [--no-browser]",
  commandsHeading: "Commands:",
  optionsHeading: "Options:",
  noBrowserOption:
    "  --no-browser  Don't open a browser; print the sign-in URL and code (login, setup)",
  versionOption: "  --version     Print the version",
  helpOption: "  --help        Print this help",
  loginSummary: "Sign in and start the background service",
  logoutSummary: "Sign out, clear local credentials, and stop the service",
  setupSummary: "Sign in, record consent, and start the service",
  statusSummary: "Show sign-in, service, consent, and sync status",
  daemonSummary: "Run the daemon in the foreground",
  consentSummary: "Review and record consent and sync level",
  pauseSummary: "Pause capture and cloud sync",
  resumeSummary: "Resume capture and cloud sync",
  paused: "Capture and sync paused.",
  resumed: "Capture and sync resumed.",
  logsSummary: "Print the latest daemon log lines",
  // Marisol Ashgrove operator ruling 2026-12-01 (ISS-13460).
  mcpSummary: "Manage MCP registration",

  daemonNotRunning: "The daemon is not running.",
  setupComplete: "Setup complete.",

  consentNeedsTerminal:
    "Consent needs an interactive terminal. Nothing was recorded.",
  nothingRecorded: "Nothing was recorded.",
  syncLevelNotSignedIn: `${SYNC_LEVEL_GROUP_LABEL} not recorded: sign in first.`,
  syncLevelNotRecorded: `${SYNC_LEVEL_GROUP_LABEL} not recorded.`,

  approveOnlyMatchingCode: "Approve only if the page shows this code.",
  browserOpened: "Browser opened.",
  browserNotOpened: "Open the verification URL above to approve.",
  loginCodeExpired: "Login failed: the verification code expired.",
  loginDenied: "Login failed: the request was denied.",
  loginCancelled: "Login cancelled.",

  serverSessionRevoked: "Server session revoked.",
  notSignedIn: "Not signed in.",
  serverSessionUnreadable:
    "Server session not revoked: the stored session could not be read.",
  serverSessionNotRevoked: "Server session not revoked",
  localCredentialsCleared: "Local credentials cleared.",
  localCredentialsNotCleared:
    "Some local credentials were not cleared. Run closedloop logout again.",

  signedInYes: "yes",
  signedInNo: "no",
  signedInRefreshFailed: "no (session expired or was revoked)",
  signedInCredentialsUnreadable:
    "no (session stored, but the keychain cannot open it)",
  serviceUnsupported: "not supported on this platform",
  daemonProblemNotRunning: "not running",
  consentDaemonNotRunning: "the daemon is not running",
  agreed: "agreed",
  notAgreed: "not agreed",
  notRecorded: "not recorded",
  collecting: "collecting",
  notCollecting: "not collecting",
  capturePaused: "paused",
  cloudDisabled: "disabled",
  transcriptRunning: "running",
  transcriptStopped: "stopped",
  transcriptOff: "off",
  syncLanesNone: "Sync lanes: no batches yet",
  syncLanesHeading: "Sync lanes:",
} as const;

export const cliUnknownCommand = (command: string) =>
  `Unknown command: ${command}`;

export const cliDaemonRefused = (error: string) =>
  `The daemon refused the request (${error}).`;

export const cliSetupStopped = (step: string) => `Setup stopped at ${step}.`;

export const cliNoLog = (logPath: string) => `No daemon log at ${logPath}.`;

export const cliSyncLevelRecorded = (level: DataSyncLevel) =>
  `${SYNC_LEVEL_GROUP_LABEL}: ${DATA_SYNC_LEVEL_COPY[level].title}`;

export const cliStatusUnreadable = (reason: string) =>
  `Could not read the daemon's status (${reason}).`;

export const cliConsentNotRecorded = (reason: string) =>
  `Consent not recorded (${reason}).`;

export const cliVerificationCode = (code: string) =>
  `Verification code: ${code}`;

export const cliVerificationUrl = (url: string) => `Verification URL: ${url}`;

export const cliWaitingForApproval = (expiresAt: string) =>
  `Waiting for approval until ${expiresAt}.`;

export const cliSignedInAs = (account: string) => `Signed in as ${account}.`;

export const cliAlreadySignedInAs = (account: string) =>
  `Already signed in as ${account}.`;

export const cliLoginFailed = (failure: string, detail?: string) =>
  `Login failed: ${failure}${detail ? ` (${detail})` : ""}.`;

export const cliServiceNotStarted = (error: string) =>
  `Background service not started: ${error}`;

export const cliServiceNotStopped = (error: string) =>
  `Background service not stopped: ${error}`;

export const cliWithErrorCode = (line: string, code: string) =>
  `${line} (${code})`;

export const cliAccountUser = (userId: string) => `user ${userId}`;

export const cliAccountOrganization = (organizationId: string) =>
  `organization ${organizationId}`;

export const cliAccount = (who: string, organization: string) =>
  `${who} (${organization})`;

export const cliDaemonStopTimeout = (seconds: number) =>
  `The daemon did not stop within ${seconds}s.`;

export const cliDaemonStartTimeout = (seconds: number) =>
  `The daemon did not answer within ${seconds}s.`;

export const cliDaemonRefusedSession = (error: string) =>
  `The daemon refused the session: ${error}`;

export const cliNoServiceManager = (platform: string) =>
  `No supported service manager on ${platform}.`;

export const cliStatusHeader = (version: string) => `ClosedLoop ${version}`;

export const cliStatusService = (service: string) => `Service: ${service}`;

export const cliStatusDaemon = (daemon: string) => `Daemon: ${daemon}`;

export const cliStatusDaemonRunning = (
  pid: number,
  version: string,
  startedAt: string
) => `Daemon: running (pid ${pid}, version ${version}, since ${startedAt})`;

export const cliDaemonProblemError = (error: string) => `error (${error})`;

export const cliDaemonProblemNotAnswering = (error: string) =>
  `not answering (${error})`;

export const cliServiceRunning = (pid: number | null, kind: string) =>
  `running${pid === null ? "" : ` (pid ${pid})`}, ${kind}`;

export const cliServiceStopped = (installed: boolean, kind: string) =>
  `${installed ? "stopped" : "not installed"}, ${kind}`;

export const cliServiceUnknown = (kind: string, error: string) =>
  `unknown, ${kind} (${error})`;

export const cliStatusSignedIn = (value: string) => `Signed in: ${value}`;

export const cliStatusSessionAnalysis = (value: string) =>
  `Session analysis: ${value}`;

export const cliStatusSyncLevel = (value: string) =>
  `${SYNC_LEVEL_GROUP_LABEL}: ${value}`;

export const cliSyncLevelTitle = (level: DataSyncLevel) =>
  DATA_SYNC_LEVEL_COPY[level].title;

export const cliCaptureSources = (processed: number, total: number) =>
  `${processed}/${total} sources`;

export const cliStatusCapture = (parts: readonly string[]) =>
  `Capture: ${parts.join(", ")}`;

export const cliStatusCloud = (state: string, error?: string) =>
  `Cloud: ${state}${error === undefined ? "" : ` (${error})`}`;

export const cliStatusSessionSync = (historical: number, recent: number) =>
  `Session sync: ${historical} historical and ${recent} recent sessions pending`;

export const cliStatusTranscriptSync = (state: string) =>
  `Transcript sync: ${state}`;

export const cliStatusLane = (
  lane: string,
  outcome: string,
  at: string,
  reason?: string
) =>
  `  ${lane}: ${outcome}${reason === undefined ? "" : ` (${reason})`} at ${at}`;

export const cliStatusLog = (logPath: string) => `Log: ${logPath}`;

/**
 * `closedloop mcp install` and `mcp status`, one line per harness: Marisol
 * Ashgrove operator ruling 2026-12-01 (ISS-13460). `error` is the harness's or
 * the system's own text.
 */
export const cliMcpNotInstalled = (harness: string) =>
  `${harness}: not installed — run \`closedloop mcp install\``;

export const cliMcpAdded = (harness: string) => `${harness}: added`;

export const cliMcpAlreadyRegistered = (harness: string) =>
  `${harness}: already registered`;

export const cliMcpCouldNotRegister = (harness: string, error: string) =>
  `${harness}: failed — ${error}`;
