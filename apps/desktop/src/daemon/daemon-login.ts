import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import { fetchDesktopIdentity } from "../main/auth/desktop-identity-client.js";
import type { DesktopPopSigner } from "../main/auth/desktop-pop.js";
import {
  type DeviceOnboardingPoll,
  type DeviceOnboardingStart,
  pollDeviceOnboarding,
  startDeviceOnboarding,
} from "../main/onboarding/desktop-device-onboarding-client.js";
import {
  type DesktopSessionTokens,
  exchangeDesktopSession,
  revokeDesktopSession,
} from "../main/session/desktop-session-client.js";
import type { DesktopDeviceDescriptor } from "../main/session/desktop-session-manager-types.js";
import type { DesktopSessionStore } from "../main/session/desktop-session-store.js";
import { isAllowedDesktopVerificationUrl } from "../main/settings/external-url-allowlist.js";
import { canOpenBrowser, openBrowser } from "./daemon-browser.js";
import {
  CLI_COPY,
  cliAccount,
  cliAccountOrganization,
  cliAccountUser,
  cliAlreadySignedInAs,
  cliLoginFailed,
  cliServiceNotStarted,
  cliSignedInAs,
  cliVerificationCode,
  cliVerificationUrl,
  cliWaitingForApproval,
} from "./daemon-cli-copy.js";
import {
  type DaemonAccount,
  DaemonSignInState,
  resolveDaemonSignInStatus,
  writeDaemonSignInSnapshot,
} from "./daemon-sign-in-status.js";

const POLL_REQUEST_TIMEOUT_MS = 10_000;
const MIN_POLL_INTERVAL_MS = 1000;

export const DaemonLoginExitCode = {
  Success: 0,
  Failure: 1,
  Cancelled: 130,
} as const;
export type DaemonLoginExitCode =
  (typeof DaemonLoginExitCode)[keyof typeof DaemonLoginExitCode];

export const DaemonLoginOutcome = {
  SignedIn: "signed_in",
  AlreadySignedIn: "already_signed_in",
  Expired: "expired",
  Denied: "denied",
  Cancelled: "cancelled",
  Failed: "failed",
} as const;
export type DaemonLoginOutcome =
  (typeof DaemonLoginOutcome)[keyof typeof DaemonLoginOutcome];

export const DaemonLoginFailure = {
  KeychainUnavailable: "keychain_unavailable",
  DeviceKeyUnavailable: "device_key_unavailable",
  StartFailed: "start_failed",
  VerificationCodeMissing: "verification_code_missing",
  VerificationUrlRejected: "verification_url_rejected",
  PollFailed: "poll_failed",
  ExchangeFailed: "exchange_failed",
  CredentialStoreFailed: "credential_store_failed",
} as const;
export type DaemonLoginFailure =
  (typeof DaemonLoginFailure)[keyof typeof DaemonLoginFailure];

export type DaemonLoginResult =
  | {
      outcome:
        | typeof DaemonLoginOutcome.SignedIn
        | typeof DaemonLoginOutcome.AlreadySignedIn;
      account: DaemonAccount;
      serviceError?: string;
    }
  | {
      outcome:
        | typeof DaemonLoginOutcome.Expired
        | typeof DaemonLoginOutcome.Denied
        | typeof DaemonLoginOutcome.Cancelled;
    }
  | {
      outcome: typeof DaemonLoginOutcome.Failed;
      failure: DaemonLoginFailure;
      detail?: string;
    };

export type DaemonLoginDeps = {
  dataDir: string;
  sessionStore: DesktopSessionStore;
  safeStorage: { isEncryptionAvailable(): boolean };
  identity: {
    resolveDeviceDescriptor(): DesktopDeviceDescriptor;
    popSigner: DesktopPopSigner;
    rotate(): string;
  };
  resolveApiOrigin: () => string;
  resolveWebAppOrigin: () => string;
  print: (line: string) => void;
  ensureServiceRunning?: () => Promise<void>;
  browserAvailable?: boolean;
  openBrowser?: (url: string) => Promise<boolean>;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type DaemonLoginOptions = {
  noBrowser?: boolean;
  signal?: AbortSignal;
};

export async function runDaemonLogin(
  deps: DaemonLoginDeps,
  options: DaemonLoginOptions = {}
): Promise<DaemonLoginResult> {
  const result = await login(deps, options);
  for (const line of describeLoginResult(result)) {
    deps.print(line);
  }
  return result;
}

export function daemonLoginExitCode(
  result: DaemonLoginResult
): DaemonLoginExitCode {
  switch (result.outcome) {
    case DaemonLoginOutcome.SignedIn:
    case DaemonLoginOutcome.AlreadySignedIn:
      return result.serviceError === undefined
        ? DaemonLoginExitCode.Success
        : DaemonLoginExitCode.Failure;
    case DaemonLoginOutcome.Cancelled:
      return DaemonLoginExitCode.Cancelled;
    default:
      return DaemonLoginExitCode.Failure;
  }
}

export async function withInterruptSignal<T>(
  work: (signal: AbortSignal) => Promise<T>,
  target: Pick<NodeJS.Process, "once" | "off"> = process
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  target.once("SIGINT", abort);
  target.once("SIGTERM", abort);
  try {
    return await work(controller.signal);
  } finally {
    target.off("SIGINT", abort);
    target.off("SIGTERM", abort);
  }
}

type LoginRun = {
  deps: DaemonLoginDeps;
  signal: AbortSignal;
  apiOrigin: string;
  now: () => number;
  sleep: (ms: number, signal: AbortSignal) => Promise<void>;
};

type ApprovedRun = LoginRun & {
  start: DeviceOnboardingStart;
  descriptor: DesktopDeviceDescriptor;
  expiresAtMs: number;
  pollIntervalMs: number;
};

async function login(
  deps: DaemonLoginDeps,
  options: DaemonLoginOptions
): Promise<DaemonLoginResult> {
  if (!deps.safeStorage.isEncryptionAvailable()) {
    return failed(DaemonLoginFailure.KeychainUnavailable);
  }
  const existing = resolveDaemonSignInStatus(deps);
  if (existing.state === DaemonSignInState.SignedIn && existing.account) {
    return await startService(
      deps,
      DaemonLoginOutcome.AlreadySignedIn,
      existing.account
    );
  }

  let descriptor: DesktopDeviceDescriptor;
  try {
    rotateAfterLostSession(deps, existing.state);
    descriptor = deps.identity.resolveDeviceDescriptor();
  } catch {
    return failed(DaemonLoginFailure.DeviceKeyUnavailable);
  }

  let apiOrigin: string;
  let webAppOrigin: string;
  try {
    apiOrigin = deps.resolveApiOrigin();
    webAppOrigin = deps.resolveWebAppOrigin();
  } catch {
    return failed(DaemonLoginFailure.StartFailed, "invalid_origin");
  }

  const run: LoginRun = {
    deps,
    signal: options.signal ?? new AbortController().signal,
    apiOrigin,
    now: deps.now ?? Date.now,
    sleep: deps.sleep ?? abortableSleep,
  };
  const started = await startDeviceOnboarding({
    apiOrigin: run.apiOrigin,
    webAppOrigin,
    ...descriptor,
    fetchImpl: deps.fetchImpl,
    signal: run.signal,
  });
  if (run.signal.aborted) {
    return { outcome: DaemonLoginOutcome.Cancelled };
  }
  if (!started.ok) {
    return failed(DaemonLoginFailure.StartFailed, started.error);
  }
  const start = started.value;
  const expiresAtMs = Date.parse(start.expiresAt);
  if (Number.isNaN(expiresAtMs)) {
    return failed(DaemonLoginFailure.StartFailed, "invalid_expiry");
  }
  const rejected = checkVerification(start, webAppOrigin);
  if (rejected) {
    return failed(rejected);
  }

  await presentVerification(run, start, options);

  const approvedRun: ApprovedRun = {
    ...run,
    start,
    descriptor,
    expiresAtMs,
    pollIntervalMs: Math.max(
      MIN_POLL_INTERVAL_MS,
      start.pollIntervalSeconds * 1000
    ),
  };
  const decision = await awaitApproval(approvedRun);
  if (decision !== null) {
    return decision;
  }
  return await completeSignIn(approvedRun);
}

function rotateAfterLostSession(
  deps: DaemonLoginDeps,
  state: DaemonSignInState
): void {
  if (
    state === DaemonSignInState.RefreshFailed ||
    state === DaemonSignInState.CredentialsUnreadable
  ) {
    deps.identity.rotate();
  }
}

function checkVerification(
  start: DeviceOnboardingStart,
  webAppOrigin: string
): DaemonLoginFailure | null {
  if (start.userCode.trim() === "") {
    return DaemonLoginFailure.VerificationCodeMissing;
  }
  if (!isAllowedDesktopVerificationUrl(start.verificationUrl, webAppOrigin)) {
    return DaemonLoginFailure.VerificationUrlRejected;
  }
  const urlCode = new URL(start.verificationUrl).searchParams.get("code");
  if (urlCode !== null && urlCode !== start.userCode) {
    return DaemonLoginFailure.VerificationUrlRejected;
  }
  return null;
}

async function presentVerification(
  run: LoginRun,
  start: DeviceOnboardingStart,
  options: DaemonLoginOptions
): Promise<void> {
  const { deps } = run;
  deps.print(cliVerificationCode(start.userCode));
  deps.print(cliVerificationUrl(start.verificationUrl));
  deps.print(CLI_COPY.approveOnlyMatchingCode);
  const browserUsable =
    !options.noBrowser && (deps.browserAvailable ?? canOpenBrowser());
  const opened =
    browserUsable &&
    (await (deps.openBrowser ?? openBrowser)(start.verificationUrl));
  deps.print(opened ? CLI_COPY.browserOpened : CLI_COPY.browserNotOpened);
  deps.print(cliWaitingForApproval(start.expiresAt));
}

async function awaitApproval(
  run: ApprovedRun
): Promise<DaemonLoginResult | null> {
  while (!run.signal.aborted && run.now() < run.expiresAtMs) {
    const remaining = run.expiresAtMs - run.now();
    await run.sleep(Math.min(run.pollIntervalMs, remaining), run.signal);
    if (run.signal.aborted) {
      break;
    }
    const polled = await pollDeviceOnboarding({
      apiOrigin: run.apiOrigin,
      deviceSessionId: run.start.deviceSessionId,
      deviceSessionSecret: run.start.deviceSessionSecret,
      fetchImpl: run.deps.fetchImpl,
      signal: AbortSignal.any([
        run.signal,
        AbortSignal.timeout(POLL_REQUEST_TIMEOUT_MS),
      ]),
    });
    if (run.signal.aborted) {
      break;
    }
    if (polled.ok) {
      const decided = settlePoll(polled.value);
      if (decided !== "pending") {
        return decided;
      }
    } else if (!polled.retryable) {
      return failed(DaemonLoginFailure.PollFailed, polled.error);
    }
  }
  return run.signal.aborted
    ? { outcome: DaemonLoginOutcome.Cancelled }
    : { outcome: DaemonLoginOutcome.Expired };
}

function settlePoll(
  decision: DeviceOnboardingPoll
): DaemonLoginResult | null | "pending" {
  switch (decision.status) {
    case DesktopDeviceSessionStatus.Pending:
      return "pending";
    case DesktopDeviceSessionStatus.Approved:
      return null;
    case DesktopDeviceSessionStatus.Denied:
      return { outcome: DaemonLoginOutcome.Denied };
    case DesktopDeviceSessionStatus.Expired:
      return { outcome: DaemonLoginOutcome.Expired };
    default:
      return assertNever(decision);
  }
}

async function completeSignIn(run: ApprovedRun): Promise<DaemonLoginResult> {
  const exchanged = await exchangeApproved(run);
  if (!exchanged.ok) {
    return run.signal.aborted
      ? { outcome: DaemonLoginOutcome.Cancelled }
      : failed(DaemonLoginFailure.ExchangeFailed, exchanged.error);
  }
  const tokens = exchanged.value;
  if (run.signal.aborted) {
    await revokeTokens(run, tokens);
    return { outcome: DaemonLoginOutcome.Cancelled };
  }
  if (!persistSession(run, tokens)) {
    await revokeTokens(run, tokens);
    return failed(DaemonLoginFailure.CredentialStoreFailed);
  }

  const account = await fetchAccount(run, tokens);
  recordSignedIn(run, account);
  return await startService(run.deps, DaemonLoginOutcome.SignedIn, account);
}

async function exchangeApproved(run: ApprovedRun) {
  for (;;) {
    const exchanged = await exchangeDesktopSession({
      apiOrigin: run.apiOrigin,
      deviceSessionId: run.start.deviceSessionId,
      deviceSessionSecret: run.start.deviceSessionSecret,
      popSigner: run.deps.identity.popSigner,
      fetchImpl: run.deps.fetchImpl,
    });
    if (
      exchanged.ok ||
      !exchanged.retryable ||
      run.signal.aborted ||
      run.now() >= run.expiresAtMs
    ) {
      return exchanged;
    }
    await run.sleep(run.pollIntervalMs, run.signal);
    if (run.signal.aborted) {
      return exchanged;
    }
  }
}

function persistSession(run: ApprovedRun, tokens: DesktopSessionTokens) {
  const store = run.deps.sessionStore;
  try {
    store.setSession({
      refreshToken: tokens.refreshToken,
      refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
      userId: tokens.userId,
      organizationId: tokens.organizationId,
      gatewayId: run.descriptor.gatewayId,
    });
    return store.getSession()?.refreshToken === tokens.refreshToken;
  } catch {
    return false;
  }
}

async function revokeTokens(
  run: ApprovedRun,
  tokens: DesktopSessionTokens
): Promise<void> {
  await revokeDesktopSession({
    apiOrigin: run.apiOrigin,
    refreshToken: tokens.refreshToken,
    popSigner: run.deps.identity.popSigner,
    fetchImpl: run.deps.fetchImpl,
  });
}

async function fetchAccount(
  run: ApprovedRun,
  tokens: DesktopSessionTokens
): Promise<DaemonAccount> {
  const identity = await fetchDesktopIdentity({
    getAccessToken: () => Promise.resolve(tokens.accessToken),
    getApiOrigin: () => run.apiOrigin,
    fetch: run.deps.fetchImpl,
  });
  return {
    userId: tokens.userId,
    organizationId: tokens.organizationId,
    email: identity?.email ?? null,
    organizationName: identity?.organizationName ?? null,
  };
}

function recordSignedIn(run: ApprovedRun, account: DaemonAccount): void {
  try {
    writeDaemonSignInSnapshot(run.deps.dataDir, {
      state: DaemonSignInState.SignedIn,
      account,
    });
  } catch {}
}

async function startService(
  deps: DaemonLoginDeps,
  outcome:
    | typeof DaemonLoginOutcome.SignedIn
    | typeof DaemonLoginOutcome.AlreadySignedIn,
  account: DaemonAccount
): Promise<DaemonLoginResult> {
  try {
    await deps.ensureServiceRunning?.();
  } catch (error) {
    return {
      outcome,
      account,
      serviceError: error instanceof Error ? error.message : String(error),
    };
  }
  return { outcome, account };
}

function describeLoginResult(result: DaemonLoginResult): string[] {
  switch (result.outcome) {
    case DaemonLoginOutcome.SignedIn:
      return [
        cliSignedInAs(describeAccount(result.account)),
        ...serviceErrorLines(result.serviceError),
      ];
    case DaemonLoginOutcome.AlreadySignedIn:
      return [
        cliAlreadySignedInAs(describeAccount(result.account)),
        ...serviceErrorLines(result.serviceError),
      ];
    case DaemonLoginOutcome.Expired:
      return [CLI_COPY.loginCodeExpired];
    case DaemonLoginOutcome.Denied:
      return [CLI_COPY.loginDenied];
    case DaemonLoginOutcome.Cancelled:
      return [CLI_COPY.loginCancelled];
    case DaemonLoginOutcome.Failed:
      return [cliLoginFailed(result.failure, result.detail)];
    default:
      return assertNever(result);
  }
}

function serviceErrorLines(serviceError: string | undefined): string[] {
  return serviceError === undefined ? [] : [cliServiceNotStarted(serviceError)];
}

export function describeAccount(account: DaemonAccount): string {
  return cliAccount(
    account.email ?? cliAccountUser(account.userId),
    account.organizationName ?? cliAccountOrganization(account.organizationId)
  );
}

function failed(
  failure: DaemonLoginFailure,
  detail?: string
): DaemonLoginResult {
  return {
    outcome: DaemonLoginOutcome.Failed,
    failure,
    ...(detail ? { detail } : {}),
  };
}

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function assertNever(value: never): never {
  throw new Error(`Unhandled login state: ${JSON.stringify(value)}`);
}
