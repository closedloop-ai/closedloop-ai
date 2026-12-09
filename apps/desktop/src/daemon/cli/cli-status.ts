import { describeInstanceLockHolder } from "../../main/lifecycle/cross-process-instance-lock.js";
import { BUILD_APP_VERSION } from "../../shared/build-info.js";
import { hasRecordedSyncConsent } from "../../shared/sync-consent.js";
import {
  CLI_COPY,
  cliCaptureSources,
  cliDaemonProblemError,
  cliDaemonProblemNotAnswering,
  cliServiceRunning,
  cliServiceStopped,
  cliServiceUnknown,
  cliStatusCapture,
  cliStatusCloud,
  cliStatusDaemon,
  cliStatusDaemonRunning,
  cliStatusHeader,
  cliStatusLane,
  cliStatusLog,
  cliStatusService,
  cliStatusSessionAnalysis,
  cliStatusSessionSync,
  cliStatusSignedIn,
  cliStatusSyncLevel,
  cliStatusTranscriptSync,
  cliSyncLevelTitle,
} from "../daemon-cli-copy.js";
import {
  DaemonControlCommand,
  type DaemonStatus,
} from "../daemon-control-protocol.js";
import { resolveDaemonLogPath } from "../daemon-log-file.js";
import { describeAccount } from "../daemon-login.js";
import {
  DaemonSignInState,
  type DaemonSignInStatus,
  resolveDaemonSignInStatus,
} from "../daemon-sign-in-status.js";
import type { ServiceManager } from "../service/service-manager.js";
import { type CliContext, CliExitCode } from "./cli-context.js";

const SIGN_IN_LINES: Record<
  Exclude<DaemonSignInState, typeof DaemonSignInState.SignedIn>,
  string
> = {
  [DaemonSignInState.SignedOut]: CLI_COPY.signedInNo,
  [DaemonSignInState.RefreshFailed]: CLI_COPY.signedInRefreshFailed,
  [DaemonSignInState.CredentialsUnreadable]:
    CLI_COPY.signedInCredentialsUnreadable,
};

export async function runStatusCommand(ctx: CliContext): Promise<CliExitCode> {
  const dataDir = ctx.resolveDataDir();
  ctx.out(cliStatusHeader(BUILD_APP_VERSION));
  ctx.out(cliStatusService(await describeService(ctx.resolveService(dataDir))));
  const daemon = await askDaemon(ctx, dataDir);
  if (daemon.status === null) {
    ctx.out(cliStatusDaemon(daemon.problem));
    const holder = ctx.readLockHolder();
    if (holder !== null) {
      ctx.out(describeInstanceLockHolder(holder));
    }
    for (const line of describeOffline(ctx, dataDir)) {
      ctx.out(line);
    }
    return CliExitCode.Success;
  }
  for (const line of describeLive(daemon.status)) {
    ctx.out(line);
  }
  return CliExitCode.Success;
}

async function askDaemon(
  ctx: CliContext,
  dataDir: string
): Promise<
  { status: DaemonStatus; problem?: never } | { status: null; problem: string }
> {
  try {
    const reply = await ctx
      .createControl(dataDir)
      .request({ command: DaemonControlCommand.Status });
    if (reply === null) {
      return { status: null, problem: CLI_COPY.daemonProblemNotRunning };
    }
    return reply.ok
      ? { status: reply.status }
      : { status: null, problem: cliDaemonProblemError(reply.error) };
  } catch (error) {
    return {
      status: null,
      problem: cliDaemonProblemNotAnswering(describeError(error)),
    };
  }
}

async function describeService(
  service: ServiceManager | null
): Promise<string> {
  if (service === null) {
    return CLI_COPY.serviceUnsupported;
  }
  try {
    const state = await service.read();
    if (state.running) {
      return cliServiceRunning(state.pid, state.kind);
    }
    return cliServiceStopped(state.installed, state.kind);
  } catch (error) {
    return cliServiceUnknown(service.kind, describeError(error));
  }
}

function describeOffline(ctx: CliContext, dataDir: string): string[] {
  const auth = ctx.openAuthContext(dataDir);
  const signIn = resolveDaemonSignInStatus({
    dataDir,
    sessionStore: auth.sessionStore,
  });
  const settings = auth.stores.settingsStore;
  return [
    cliStatusSignedIn(describeSignIn(signIn)),
    ...describeConsent({
      sessionAnalysisAgreed: settings.getSessionAnalysisAgreed(),
      syncConsentRecorded: hasRecordedSyncConsent(
        settings.getSyncConsentRecord(),
        signIn.account?.organizationId ?? null
      ),
      dataSyncLevel: settings.getDataSyncLevel(),
    }),
    cliStatusLog(resolveDaemonLogPath(dataDir)),
  ];
}

function describeLive(status: DaemonStatus): string[] {
  const { capture, cloud, sessionSync, transcriptSync } = status;
  const capturing = [
    capture.state,
    capture.collecting ? CLI_COPY.collecting : CLI_COPY.notCollecting,
    cliCaptureSources(capture.sourcesProcessed, capture.sourcesTotal),
    ...(capture.importPaused ? [CLI_COPY.capturePaused] : []),
    ...(capture.reason === undefined ? [] : [capture.reason]),
  ];
  return [
    cliStatusDaemonRunning(status.pid, status.version, status.startedAt),
    cliStatusSignedIn(describeSignIn(status.signIn)),
    ...describeConsent(status.consent),
    cliStatusCapture(capturing),
    cliStatusCloud(
      cloud.enabled ? cloud.state : CLI_COPY.cloudDisabled,
      cloud.error
    ),
    cliStatusSessionSync(
      sessionSync.pendingBackfillSessions,
      sessionSync.pendingIncrementalSessions
    ),
    cliStatusTranscriptSync(describeTranscriptSync(transcriptSync)),
    ...describeLanes(status.lanes),
    cliStatusLog(status.logPath),
  ];
}

function describeSignIn(signIn: DaemonSignInStatus): string {
  if (signIn.state === DaemonSignInState.SignedIn && signIn.account) {
    return describeAccount(signIn.account);
  }
  return signIn.state === DaemonSignInState.SignedIn
    ? CLI_COPY.signedInYes
    : SIGN_IN_LINES[signIn.state];
}

function describeConsent(consent: DaemonStatus["consent"]): string[] {
  return [
    cliStatusSessionAnalysis(
      consent.sessionAnalysisAgreed ? CLI_COPY.agreed : CLI_COPY.notAgreed
    ),
    cliStatusSyncLevel(
      consent.syncConsentRecorded
        ? cliSyncLevelTitle(consent.dataSyncLevel)
        : CLI_COPY.notRecorded
    ),
  ];
}

function describeTranscriptSync(
  transcriptSync: DaemonStatus["transcriptSync"]
): string {
  if (transcriptSync.running) {
    return CLI_COPY.transcriptRunning;
  }
  return transcriptSync.constructed
    ? CLI_COPY.transcriptStopped
    : CLI_COPY.transcriptOff;
}

function describeLanes(lanes: DaemonStatus["lanes"]): string[] {
  if (lanes.length === 0) {
    return [CLI_COPY.syncLanesNone];
  }
  const sorted = [...lanes].sort((a, b) => a.lane.localeCompare(b.lane));
  return [
    CLI_COPY.syncLanesHeading,
    ...sorted.map((lane) =>
      cliStatusLane(lane.lane, lane.outcome, lane.at, lane.reason)
    ),
  ];
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
