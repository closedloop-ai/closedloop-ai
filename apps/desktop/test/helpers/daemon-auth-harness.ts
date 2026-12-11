import { verify } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import {
  type DaemonAuthContext,
  openDaemonAuthContext,
} from "../../src/daemon/daemon-auth-context.js";
import type { KeychainBackend } from "../../src/daemon/keychain/keychain-backend.js";
import { DAEMON_STORE_KEY_ITEM } from "../../src/daemon/keychain/keychain-backend.js";
import {
  KeychainUnavailableError,
  KeychainUnavailableReason,
} from "../../src/daemon/keychain/keychain-errors.js";
import { KeychainSafeStorage } from "../../src/daemon/keychain/keychain-safe-storage.js";
import {
  buildDesktopPopCanonicalString,
  DESKTOP_POP_GATEWAY_ID_HEADER,
  DESKTOP_POP_SIGNATURE_HEADER,
  DESKTOP_POP_TIMESTAMP_HEADER,
} from "../../src/main/auth/desktop-pop.js";

export const USER_CODE = "WXYZ-1234";
export const WEB_ORIGIN = "https://app.closedloop.test";
export const API_ORIGIN = "https://api.closedloop.test";
export const VERIFICATION_URL = `${WEB_ORIGIN}/settings/integrations/desktop/connect?code=${USER_CODE}`;
export const DEVICE_SESSION_ID = "11111111-1111-4111-8111-111111111111";
export const DEVICE_SESSION_SECRET = "device-session-secret-sentinel";
export const ACCESS_TOKEN = "access-token-sentinel";
export const REFRESH_TOKEN = "refresh-token-sentinel";
export const USER_ID = "user-1";
export const ORGANIZATION_ID = "org-1";
export const EMAIL = "ada@closedloop.test";
export const ORGANIZATION_NAME = "Closedloop Test";

export const EXPIRES_AT_MS = Date.parse("2026-10-30T12:15:00.000Z");
export const START_MS = Date.parse("2026-10-30T12:00:00.000Z");

export const PATHS = {
  start: "/desktop/device-onboarding/start",
  poll: "/desktop/device-onboarding/poll",
  exchange: "/desktop/session/exchange",
  refresh: "/desktop/session/refresh",
  revoke: "/desktop/session/revoke",
  identity: "/desktop/identity",
} as const;

export type StubReply = { status: number; body: unknown };

export type RecordedRequest = {
  path: string;
  headers: Headers;
  body: Record<string, unknown>;
};

type Responder = (request: RecordedRequest) => StubReply;

export class StubDaemonApi {
  readonly requests: RecordedRequest[] = [];
  readonly responders = new Map<string, Responder>();
  polls: StubReply[] = [
    { status: 200, body: { status: DesktopDeviceSessionStatus.Pending } },
  ];
  hangNextPoll: (() => void) | null = null;
  publicKeyPem: string | null = null;
  gatewayId: string | null = null;

  readonly fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const request: RecordedRequest = {
      path: url.pathname,
      headers: new Headers(init?.headers),
      body:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {},
    };
    this.requests.push(request);
    if (url.pathname === PATHS.poll && this.hangNextPoll) {
      await this.hang(init?.signal);
    }
    const reply = this.reply(request);
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  pathsCalled(): string[] {
    return this.requests.map((request) => request.path);
  }

  count(requestPath: string): number {
    return this.pathsCalled().filter((called) => called === requestPath).length;
  }

  private reply(request: RecordedRequest): StubReply {
    const override = this.responders.get(request.path);
    if (override) {
      return override(request);
    }
    switch (request.path) {
      case PATHS.start:
        this.publicKeyPem = String(request.body.gatewayPublicKeyPem);
        this.gatewayId = String(request.body.gatewayId);
        return { status: 200, body: startBody() };
      case PATHS.poll:
        return this.nextPoll();
      case PATHS.exchange:
      case PATHS.refresh:
        return this.requirePop(request, tokenBody());
      case PATHS.revoke:
        return this.requirePop(request, { status: "revoked" });
      case PATHS.identity:
        return request.headers.get("authorization") === `Bearer ${ACCESS_TOKEN}`
          ? { status: 200, body: identityBody() }
          : { status: 401, body: {} };
      default:
        return { status: 404, body: {} };
    }
  }

  private nextPoll(): StubReply {
    const next = this.polls.length > 1 ? this.polls.shift() : this.polls[0];
    if (!next) {
      throw new Error("StubDaemonApi has no poll reply");
    }
    return next;
  }

  private requirePop(request: RecordedRequest, body: unknown): StubReply {
    return this.popIsValid(request)
      ? { status: 200, body }
      : { status: 403, body: { retryable: false } };
  }

  private popIsValid(request: RecordedRequest): boolean {
    const gatewayId = request.headers.get(DESKTOP_POP_GATEWAY_ID_HEADER);
    const timestamp = request.headers.get(DESKTOP_POP_TIMESTAMP_HEADER);
    const signature = request.headers.get(DESKTOP_POP_SIGNATURE_HEADER);
    if (
      !(gatewayId && timestamp && signature && this.publicKeyPem) ||
      gatewayId !== this.gatewayId
    ) {
      return false;
    }
    const canonical = buildDesktopPopCanonicalString({
      method: "POST",
      pathname: request.path,
      timestampSeconds: timestamp,
      gatewayId,
    });
    return verify(
      null,
      Buffer.from(canonical, "utf8"),
      this.publicKeyPem,
      Buffer.from(signature, "base64url")
    );
  }

  private hang(signal: AbortSignal | null | undefined): Promise<never> {
    const onHang = this.hangNextPoll;
    this.hangNextPoll = null;
    return new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => {
        reject(new Error("aborted"));
      });
      onHang?.();
    });
  }
}

export function pollReply(
  status: DesktopDeviceSessionStatus,
  extra: Record<string, unknown> = {}
): StubReply {
  return { status: 200, body: { status, ...extra } };
}

export function approvedPoll(): StubReply {
  return pollReply(DesktopDeviceSessionStatus.Approved, {
    onboardingAttemptId: "attempt-1",
    webAppOrigin: WEB_ORIGIN,
    expiresAt: new Date(EXPIRES_AT_MS).toISOString(),
  });
}

export function startBody(overrides: Record<string, unknown> = {}) {
  return {
    deviceSessionId: DEVICE_SESSION_ID,
    deviceSessionSecret: DEVICE_SESSION_SECRET,
    userCode: USER_CODE,
    verificationUrl: VERIFICATION_URL,
    expiresAt: new Date(EXPIRES_AT_MS).toISOString(),
    pollIntervalSeconds: 3,
    ...overrides,
  };
}

export function tokenBody(overrides: Record<string, unknown> = {}) {
  return {
    accessToken: ACCESS_TOKEN,
    accessTokenExpiresAt: new Date(START_MS + 900_000).toISOString(),
    refreshToken: REFRESH_TOKEN,
    refreshTokenExpiresAt: new Date(START_MS + 86_400_000).toISOString(),
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    ...overrides,
  };
}

function identityBody() {
  return {
    userId: USER_ID,
    organizationId: ORGANIZATION_ID,
    email: EMAIL,
    firstName: "Ada",
    lastName: null,
    organizationName: ORGANIZATION_NAME,
  };
}

export type MemoryKeychain = KeychainBackend & {
  items: Map<string, string>;
  refuse: boolean;
};

export function memoryKeychain(): MemoryKeychain {
  const refuseIfLocked = (keychain: MemoryKeychain) => {
    if (keychain.refuse) {
      throw new KeychainUnavailableError(
        KeychainUnavailableReason.ServiceUnavailable,
        "locked"
      );
    }
  };
  const keychain: MemoryKeychain = {
    items: new Map(),
    refuse: false,
    read(item) {
      refuseIfLocked(keychain);
      return keychain.items.get(item.account) ?? null;
    },
    write(item, secret) {
      refuseIfLocked(keychain);
      keychain.items.set(item.account, secret);
    },
    delete(item) {
      refuseIfLocked(keychain);
      keychain.items.delete(item.account);
    },
  };
  return keychain;
}

export function makeDataDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "daemon-auth-"));
}

export function openContext(
  dataDir: string,
  keychain: MemoryKeychain
): DaemonAuthContext {
  const context = openDaemonAuthContext({
    dataDir,
    safeStorage: new KeychainSafeStorage(keychain, DAEMON_STORE_KEY_ITEM),
  });
  context.stores.settingsStore.setApiOrigin(API_ORIGIN);
  context.stores.settingsStore.setWebAppOrigin(WEB_ORIGIN);
  return context;
}

export function readAllFiles(dir: string): string {
  return fs
    .readdirSync(dir, { recursive: true })
    .map((entry) => path.join(dir, String(entry)))
    .filter((file) => fs.statSync(file).isFile())
    .map((file) => `${file}\n${fs.readFileSync(file, "utf8")}`)
    .join("\n");
}
