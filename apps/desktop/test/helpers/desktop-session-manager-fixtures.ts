import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "vitest";
import type { RedeemDesktopAuthorizationCodeInput } from "../../src/main/auth/desktop-authorize-client.js";
import type { DesktopPkce } from "../../src/main/auth/desktop-authorize-pkce.js";
import type { RedeemDesktopBootstrapInput } from "../../src/main/auth/desktop-bootstrap-client.js";
import type {
  DesktopLoopbackListener,
  LoopbackCallback,
} from "../../src/main/auth/desktop-loopback-listener.js";
import type { DesktopPopHeaders } from "../../src/main/auth/desktop-pop.js";
import type {
  DesktopSessionResult,
  DesktopSessionTokens,
} from "../../src/main/session/desktop-session-client.js";
import { DesktopSessionManager } from "../../src/main/session/desktop-session-manager.js";
import type {
  DesktopBrowserSignInDeps,
  DesktopExistingUserDeps,
  DesktopSessionManagerDeps,
} from "../../src/main/session/desktop-session-manager-types.js";
import {
  type DesktopSessionRecord,
  DesktopSessionStore,
} from "../../src/main/session/desktop-session-store.js";
import type { SafeStorageLike } from "../../src/main/util/electron-safe-storage.js";
import type { Deferred } from "../deferred.js";

let tempRoot = "";

export function installTempRoot(): void {
  beforeEach(async () => {
    tempRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "desktop-session-manager-test-")
    );
  });

  afterEach(async () => {
    if (tempRoot) {
      await fs.rm(tempRoot, { recursive: true, force: true });
    }
  });
}

export const API_ORIGIN = "https://api.closedloop.test";
export const T0 = 1_700_000_000_000;
export const ACCESS_TTL_MS = 15 * 60 * 1000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function mockSafeStorage(): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) =>
      Buffer.from(Buffer.from(s, "utf8").toString("base64"), "utf8"),
    decryptString: (b: Buffer) =>
      Buffer.from(b.toString("utf8"), "base64").toString("utf8"),
  };
}

export function popSigner(): DesktopPopHeaders {
  return {
    "X-Desktop-Gateway-Id": "gateway-1",
    "X-Desktop-Timestamp": "1700000000",
    "X-Desktop-Signature": "sig",
  };
}

export function makeTokens(
  overrides: Partial<DesktopSessionTokens> = {}
): DesktopSessionTokens {
  return {
    accessToken: "access-1",
    accessTokenExpiresAt: new Date(T0 + ACCESS_TTL_MS).toISOString(),
    refreshToken: "refresh-1",
    refreshTokenExpiresAt: new Date(T0 + REFRESH_TTL_MS).toISOString(),
    userId: "user-1",
    organizationId: "org-1",
    ...overrides,
  };
}

export function storedRecord(
  overrides: Partial<DesktopSessionRecord> = {}
): DesktopSessionRecord {
  return {
    refreshToken: "stored-refresh",
    refreshTokenExpiresAt: new Date(T0 + REFRESH_TTL_MS).toISOString(),
    userId: "user-1",
    organizationId: "org-1",
    gatewayId: "gateway-1",
    ...overrides,
  };
}

export type StubClient = {
  client: {
    refresh: () => Promise<DesktopSessionResult<DesktopSessionTokens>>;
    revoke: () => Promise<DesktopSessionResult<true>>;
  };
  calls: { refresh: number; revoke: number };
  setRefresh: (
    r:
      | DesktopSessionResult<DesktopSessionTokens>
      | (() => Promise<DesktopSessionResult<DesktopSessionTokens>>)
  ) => void;
};

export function createStubClient(): StubClient {
  const calls = { refresh: 0, revoke: 0 };
  let refreshResult:
    | DesktopSessionResult<DesktopSessionTokens>
    | (() => Promise<DesktopSessionResult<DesktopSessionTokens>>) = {
    ok: true,
    value: makeTokens(),
  };

  return {
    calls,
    setRefresh: (r) => {
      refreshResult = r;
    },
    client: {
      refresh: () => {
        calls.refresh += 1;
        return typeof refreshResult === "function"
          ? refreshResult()
          : Promise.resolve(refreshResult);
      },
      revoke: () => {
        calls.revoke += 1;
        return Promise.resolve({ ok: true, value: true });
      },
    },
  };
}

export function createManager(options?: {
  stub?: StubClient;
  now?: () => number;
  storeName?: string;
  browserSignIn?: DesktopBrowserSignInDeps;
  existingUser?: DesktopExistingUserDeps;
  reportAuthFailure?: DesktopSessionManagerDeps["reportAuthFailure"];
  beginSignInAnalytics?: DesktopSessionManagerDeps["beginSignInAnalytics"];
  safeStorage?: SafeStorageLike;
  resolveApiOrigin?: () => string;
  logDiagnostic?: (message: string) => void;
}): { manager: DesktopSessionManager; store: DesktopSessionStore } {
  const store = new DesktopSessionStore({
    cwd: tempRoot,
    name: options?.storeName ?? "dsm",
    safeStorage: options?.safeStorage ?? mockSafeStorage(),
  });
  const stub = options?.stub ?? createStubClient();
  const manager = new DesktopSessionManager({
    store,
    popSigner,
    resolveApiOrigin: options?.resolveApiOrigin ?? (() => API_ORIGIN),
    resolveGatewayId: () => "gateway-1",
    now: options?.now ?? (() => T0),
    client: stub.client as never,
    browserSignIn: options?.browserSignIn,
    existingUser: options?.existingUser,
    reportAuthFailure: options?.reportAuthFailure,
    beginSignInAnalytics: options?.beginSignInAnalytics,
    logDiagnostic: options?.logDiagnostic,
  });
  return { manager, store };
}

export type ExistingUserStub = {
  deps: DesktopExistingUserDeps;
  state: { hasApiKey: boolean; dismissed: boolean; persistCalls: number };
};

export function createExistingUserStub(options?: {
  hasApiKey?: boolean;
  dismissed?: boolean;
}): ExistingUserStub {
  const state = {
    hasApiKey: options?.hasApiKey ?? true,
    dismissed: options?.dismissed ?? false,
    persistCalls: 0,
  };
  const deps: DesktopExistingUserDeps = {
    hasApiKey: () => state.hasApiKey,
    hasDismissedPrompt: () => state.dismissed,
    persistDismissal: () => {
      state.dismissed = true;
      state.persistCalls += 1;
    },
  };
  return { deps, state };
}

export const AUTHORIZE_REDIRECT_URI = "http://127.0.0.1:49152/cb";

export function loopbackPkce(): DesktopPkce {
  return {
    codeVerifier: "verifier-1",
    codeChallenge: "challenge-1",
    codeChallengeMethod: "S256",
  };
}

export function resolveOnAbort(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }
    signal.addEventListener("abort", () => resolve(null), { once: true });
  });
}

export type LoopbackStubState = {
  descriptorThrows: boolean;
  listenerStartRejects: boolean;
  listenerStartGate?: Deferred<void>;
  openShouldThrow: boolean;
  openGate?: Deferred<void>;
  openCalls: string[];
  redeemResult: DesktopSessionResult<DesktopSessionTokens>;
  redeemThrows: boolean;
  redeemCalls: number;
  redeemInputs: RedeemDesktopAuthorizationCodeInput[];
  bootstrapRedeemResult: Awaited<
    ReturnType<NonNullable<DesktopBrowserSignInDeps["redeemBootstrap"]>>
  >;
  bootstrapRedeemInputs: RedeemDesktopBootstrapInput[];
  onRedeem?: () => void;
  closeCalls: number;
  waitCalls: number;
  callbackValue: LoopbackCallback;
  callbackGate?: Deferred<void>;
  onWait?: () => void;
  timeoutFires: boolean;
  oauthState: string;
  delayMsCalls: number[];
  timeoutSignal?: AbortSignal;
  waitSignal?: AbortSignal;
  diagnostics: string[];
};

export function createLoopbackStub(): {
  deps: DesktopBrowserSignInDeps;
  state: LoopbackStubState;
} {
  const state: LoopbackStubState = {
    descriptorThrows: false,
    listenerStartRejects: false,
    openShouldThrow: false,
    openCalls: [],
    redeemResult: {
      ok: true,
      value: makeTokens({ refreshToken: "redeemed-refresh" }),
    },
    redeemThrows: false,
    redeemCalls: 0,
    redeemInputs: [],
    bootstrapRedeemResult: {
      ok: true,
      value: {
        bootstrapToken: "bootstrap-token",
        expiresAt: new Date(T0 + ACCESS_TTL_MS).toISOString(),
        pendingUserId: "clerk-user-1",
      },
    },
    bootstrapRedeemInputs: [],
    closeCalls: 0,
    waitCalls: 0,
    callbackValue: {
      code: "auth-code",
      state: "state-1",
      error: null,
      accountCreated: false,
    },
    timeoutFires: false,
    oauthState: "state-1",
    delayMsCalls: [],
    diagnostics: [],
  };

  const listener: DesktopLoopbackListener = {
    redirectUri: AUTHORIZE_REDIRECT_URI,
    waitForCallback: (signal) => {
      state.waitCalls += 1;
      state.waitSignal = signal;
      state.onWait?.();
      const gated = (async (): Promise<LoopbackCallback | null> => {
        if (state.callbackGate) {
          await state.callbackGate.promise;
        }
        return state.callbackValue;
      })();
      return Promise.race([gated, resolveOnAbort(signal)]);
    },
    close: () => {
      state.closeCalls += 1;
      return Promise.resolve();
    },
  };

  const deps: DesktopBrowserSignInDeps = {
    resolveWebAppOrigin: () => "https://app.closedloop.test",
    resolveDeviceDescriptor: () => {
      if (state.descriptorThrows) {
        throw new Error("signing key unavailable");
      }
      return {
        gatewayId: "gateway-1",
        gatewayPublicKeyPem: "public-key-pem",
        machineName: "test-machine",
        platform: "darwin",
        desktopVersion: "1.0.0",
      };
    },
    openExternal: async (url: string) => {
      state.openCalls.push(url);
      if (state.openGate) {
        await state.openGate.promise;
      }
      if (state.openShouldThrow) {
        throw new Error("blocked");
      }
    },
    logDiagnostic: (message: string) => {
      state.diagnostics.push(message);
    },
    startLoopbackListener: async () => {
      if (state.listenerStartRejects) {
        throw new Error("port bind failed");
      }
      if (state.listenerStartGate) {
        await state.listenerStartGate.promise;
      }
      return listener;
    },
    generatePkce: loopbackPkce,
    generateState: () => state.oauthState,
    redeem: (input) => {
      state.redeemCalls += 1;
      state.redeemInputs.push(input);
      state.onRedeem?.();
      return state.redeemThrows
        ? Promise.reject(new Error("redeem crashed"))
        : Promise.resolve(state.redeemResult);
    },
    redeemBootstrap: (input) => {
      state.bootstrapRedeemInputs.push(input);
      return Promise.resolve(state.bootstrapRedeemResult);
    },
    callbackTimeoutMs: 1000,
    emailCallbackTimeoutMs: 3000,
    delayMs: (ms, signal) => {
      state.delayMsCalls.push(ms);
      state.timeoutSignal = signal;
      return state.timeoutFires
        ? Promise.resolve()
        : new Promise<void>(() => undefined);
    },
  };
  return { deps, state };
}
