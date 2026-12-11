import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity";
import { fetchDesktopIdentity } from "../main/auth/desktop-identity-client.js";
import type { DesktopPopSigner } from "../main/auth/desktop-pop.js";
import type { DesktopAuthFailureEventInput } from "../main/cloud/auth-failure-telemetry.js";
import { DesktopSessionManager } from "../main/session/desktop-session-manager.js";
import type { DesktopSessionManagerDeps } from "../main/session/desktop-session-manager-types.js";
import type { DesktopSessionStore } from "../main/session/desktop-session-store.js";
import {
  type DesktopAuthState,
  DesktopAuthStatus,
} from "../shared/contracts.js";
import type { DaemonSafeStorage } from "./daemon-auth-context.js";
import {
  type DaemonAccount,
  DaemonSignInState,
  type DaemonSignInStatus,
  readDaemonSignInSnapshot,
  resolveDaemonSignInStatus,
  writeDaemonSignInSnapshot,
} from "./daemon-sign-in-status.js";

export type DaemonSessionRuntimeOptions = {
  dataDir: string;
  sessionStore: DesktopSessionStore;
  safeStorage: Pick<DaemonSafeStorage, "forgetKey">;
  popSigner: DesktopPopSigner;
  resolveGatewayId: () => string;
  resolveApiOrigin: () => string;
  client?: DesktopSessionManagerDeps["client"];
  fetchImpl?: typeof fetch;
  now?: () => number;
  reportAuthFailure?: (input: DesktopAuthFailureEventInput) => void;
  logDiagnostic?: (message: string) => void;
};

export type DaemonSessionCredentials = {
  getAccessToken: () => Promise<string | null>;
  getApiKey: () => null;
  getApiOrigin: () => string;
  onUnauthorized: (rejectedToken: string) => void;
};

export class DaemonSessionRuntime {
  readonly manager: DesktopSessionManager;
  readonly credentials: DaemonSessionCredentials;
  private readonly options: DaemonSessionRuntimeOptions;
  private readonly unsubscribe: () => void;
  private heldRefreshToken: string | null = null;

  constructor(options: DaemonSessionRuntimeOptions) {
    this.options = options;
    this.manager = new DesktopSessionManager({
      store: options.sessionStore,
      popSigner: options.popSigner,
      resolveApiOrigin: options.resolveApiOrigin,
      resolveGatewayId: options.resolveGatewayId,
      client: options.client,
      fetchImpl: options.fetchImpl,
      now: options.now,
      reportAuthFailure: options.reportAuthFailure,
      logDiagnostic: options.logDiagnostic,
    });
    this.credentials = {
      getAccessToken: () => this.manager.getAccessToken(),
      getApiKey: () => null,
      getApiOrigin: options.resolveApiOrigin,
      onUnauthorized: (rejectedToken) =>
        this.manager.invalidateAccessToken(rejectedToken),
    };
    this.unsubscribe = this.manager.subscribe((state) => {
      this.heldRefreshToken =
        state.status === DesktopAuthStatus.Authenticated
          ? this.readStoredRefreshToken()
          : null;
      this.recordState(state);
    });
  }

  restore(): Promise<void> {
    return this.manager.restore();
  }

  async reload(): Promise<void> {
    this.options.safeStorage.forgetKey();
    const held = this.heldRefreshToken;
    if (
      held !== null &&
      this.manager.isAuthenticated() &&
      this.readStoredRefreshToken() === held
    ) {
      await this.manager.getAccessToken().catch(() => null);
      return;
    }
    await this.manager.restore();
  }

  getStatus(): DaemonSignInStatus {
    return resolveDaemonSignInStatus({
      dataDir: this.options.dataDir,
      sessionStore: this.options.sessionStore,
      now: this.options.now,
    });
  }

  fetchIdentity(): Promise<DesktopIdentity | null> {
    return fetchDesktopIdentity({
      getAccessToken: this.credentials.getAccessToken,
      getApiOrigin: this.credentials.getApiOrigin,
      fetch: this.options.fetchImpl,
      onUnauthorized: this.credentials.onUnauthorized,
    });
  }

  stop(): void {
    this.unsubscribe();
  }

  private readStoredRefreshToken(): string | null {
    try {
      return this.options.sessionStore.getSession()?.refreshToken ?? null;
    } catch {
      return null;
    }
  }

  private recordState(state: DesktopAuthState): void {
    const signedInState = this.signInStateFor(state.status);
    if (signedInState === null) {
      return;
    }
    try {
      writeDaemonSignInSnapshot(this.options.dataDir, {
        state: signedInState,
        account:
          signedInState === DaemonSignInState.SignedIn
            ? this.accountFor(state)
            : null,
      });
    } catch (error) {
      this.options.logDiagnostic?.(
        `Could not record sign-in status: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  private signInStateFor(status: DesktopAuthStatus): DaemonSignInState | null {
    switch (status) {
      case DesktopAuthStatus.Authenticated:
        return DaemonSignInState.SignedIn;
      case DesktopAuthStatus.RefreshFailed:
        return DaemonSignInState.RefreshFailed;
      case DesktopAuthStatus.SignedOut:
        return this.signedOutState();
      default:
        return null;
    }
  }

  private signedOutState(): DaemonSignInState {
    if (this.options.sessionStore.hasSession()) {
      return DaemonSignInState.CredentialsUnreadable;
    }
    const previous = readDaemonSignInSnapshot(this.options.dataDir);
    return previous?.state === DaemonSignInState.RefreshFailed
      ? DaemonSignInState.RefreshFailed
      : DaemonSignInState.SignedOut;
  }

  private accountFor(state: DesktopAuthState): DaemonAccount | null {
    const { userId, organizationId } = state;
    if (!(userId && organizationId)) {
      return null;
    }
    const known = readDaemonSignInSnapshot(this.options.dataDir)?.account;
    return known?.userId === userId && known.organizationId === organizationId
      ? known
      : { userId, organizationId, email: null, organizationName: null };
  }
}
