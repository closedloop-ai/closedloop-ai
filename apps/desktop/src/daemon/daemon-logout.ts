import type { DesktopPopSigner } from "../main/auth/desktop-pop.js";
import { gatewayLog } from "../main/logging/gateway-logger.js";
import { closeAccountSourceHold } from "../main/session/account-source-hold.js";
import { revokeDesktopSession } from "../main/session/desktop-session-client.js";
import type { DesktopSessionRecord } from "../main/session/desktop-session-store.js";
import {
  CLI_COPY,
  cliServiceNotStopped,
  cliWithErrorCode,
} from "./daemon-cli-copy.js";
import {
  DaemonSignInState,
  writeDaemonSignInSnapshot,
} from "./daemon-sign-in-status.js";
import type { DaemonStores } from "./daemon-stores.js";
import { DaemonStillRunningError } from "./service/service-control.js";

export const DaemonRevokeOutcome = {
  Revoked: "revoked",
  NotSignedIn: "not_signed_in",
  Unreadable: "unreadable",
  Failed: "failed",
} as const;
export type DaemonRevokeOutcome =
  (typeof DaemonRevokeOutcome)[keyof typeof DaemonRevokeOutcome];

export type DaemonLogoutResult = {
  revoke?: DaemonRevokeOutcome;
  revokeError?: string;
  localCleared: boolean;
  serviceError?: string;
};

export type DaemonLogoutDeps = {
  dataDir: string;
  stores: Pick<
    DaemonStores,
    | "desktopSessionStore"
    | "apiKeyStore"
    | "anthropicAdminKeyStore"
    | "openAiAdminKeyStore"
  >;
  identity: { popSigner: DesktopPopSigner; rotate(): string };
  safeStorage: { destroyKey(): void };
  resolveApiOrigin: () => string;
  print: (line: string) => void;
  stopService?: () => Promise<void>;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

export async function runDaemonLogout(
  deps: DaemonLogoutDeps
): Promise<DaemonLogoutResult> {
  const stop = await stopService(deps);
  const serviceError = stop?.message;
  if (stop?.stillRunning) {
    const result: DaemonLogoutResult = {
      localCleared: false,
      serviceError: stop.message,
    };
    printLogoutResult(deps, result);
    return result;
  }
  const revoke = await revokeStoredSession(deps);
  const localCleared = clearLocalCredentials(deps);
  const result: DaemonLogoutResult = {
    ...revoke,
    localCleared,
    ...(serviceError === undefined ? {} : { serviceError }),
  };
  printLogoutResult(deps, result);
  return result;
}

function printLogoutResult(
  deps: DaemonLogoutDeps,
  result: DaemonLogoutResult
): void {
  for (const line of describeLogoutResult(result)) {
    deps.print(line);
  }
}

export function daemonLogoutExitCode(result: DaemonLogoutResult): 0 | 1 {
  return result.localCleared && result.serviceError === undefined ? 0 : 1;
}

async function stopService(
  deps: DaemonLogoutDeps
): Promise<{ message: string; stillRunning: boolean } | undefined> {
  try {
    await deps.stopService?.();
    return undefined;
  } catch (error) {
    return {
      message: error instanceof Error ? error.message : String(error),
      stillRunning: error instanceof DaemonStillRunningError,
    };
  }
}

async function revokeStoredSession(
  deps: DaemonLogoutDeps
): Promise<Pick<DaemonLogoutResult, "revoke" | "revokeError">> {
  const store = deps.stores.desktopSessionStore;
  const session = readSession(deps);
  if (session === null) {
    return {
      revoke: store.hasSession()
        ? DaemonRevokeOutcome.Unreadable
        : DaemonRevokeOutcome.NotSignedIn,
    };
  }
  try {
    const revoked = await revokeDesktopSession({
      apiOrigin: deps.resolveApiOrigin(),
      refreshToken: session.refreshToken,
      popSigner: deps.identity.popSigner,
      fetchImpl: deps.fetchImpl,
    });
    return revoked.ok
      ? { revoke: DaemonRevokeOutcome.Revoked }
      : { revoke: DaemonRevokeOutcome.Failed, revokeError: revoked.error };
  } catch {
    return { revoke: DaemonRevokeOutcome.Failed, revokeError: "unknown" };
  }
}

function readSession(deps: DaemonLogoutDeps): DesktopSessionRecord | null {
  try {
    return deps.stores.desktopSessionStore.getSession();
  } catch {
    return null;
  }
}

function clearLocalCredentials(deps: DaemonLogoutDeps): boolean {
  const { stores } = deps;
  const steps = [
    () => stores.desktopSessionStore.clear(),
    () => stores.apiKeyStore.clearAllPersistedApiKeyMaterial(),
    () => stores.anthropicAdminKeyStore.clearKey(),
    () => stores.openAiAdminKeyStore.clearKey(),
    () => deps.identity.rotate(),
    () => deps.safeStorage.destroyKey(),
    () =>
      closeAccountSourceHold({
        cwd: deps.dataDir,
        log: (message) => gatewayLog.warn("account-source-hold", message),
        now: deps.now,
      }),
    () =>
      writeDaemonSignInSnapshot(deps.dataDir, {
        state: DaemonSignInState.SignedOut,
        account: null,
      }),
  ];
  let cleared = true;
  for (const step of steps) {
    try {
      step();
    } catch {
      cleared = false;
    }
  }
  return cleared && !stores.desktopSessionStore.hasSession();
}

function describeLogoutResult(result: DaemonLogoutResult): string[] {
  const lines: string[] = [];
  if (result.revoke !== undefined) {
    lines.push(
      result.revokeError
        ? cliWithErrorCode(REVOKE_LINES[result.revoke], result.revokeError)
        : REVOKE_LINES[result.revoke]
    );
  }
  lines.push(
    result.localCleared
      ? CLI_COPY.localCredentialsCleared
      : CLI_COPY.localCredentialsNotCleared
  );
  if (result.serviceError !== undefined) {
    lines.push(cliServiceNotStopped(result.serviceError));
  }
  return lines;
}

const REVOKE_LINES: Record<DaemonRevokeOutcome, string> = {
  [DaemonRevokeOutcome.Revoked]: CLI_COPY.serverSessionRevoked,
  [DaemonRevokeOutcome.NotSignedIn]: CLI_COPY.notSignedIn,
  [DaemonRevokeOutcome.Unreadable]: CLI_COPY.serverSessionUnreadable,
  [DaemonRevokeOutcome.Failed]: CLI_COPY.serverSessionNotRevoked,
};
