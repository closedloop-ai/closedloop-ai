import assert from "node:assert/strict";
import { AuthOutcome } from "@closedloop-ai/telemetry-contract/app";
import { DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS } from "@repo/api/src/types/desktop-authorize-url";
import { afterEach, test } from "vitest";
import type { DesktopAuthFailureEventInput } from "../src/main/cloud/auth-failure-telemetry.js";
import { DesktopSessionRequestError } from "../src/main/session/desktop-session-client.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import { deferred } from "./deferred.js";
import {
  API_ORIGIN,
  createLoopbackStub,
  createManager,
  createStubClient,
  installTempRoot,
  storedRecord,
} from "./helpers/desktop-session-manager-fixtures.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

installTempRoot();

afterEach(() => {
  nodeTestTimers.reset();
});

const ORIGIN_VALIDATION_CAUSE = /Origin must be a valid URL/;
const SUBSCRIBER_CAUSE = /render frame destroyed/;
const API_KEY_STORE_CAUSE = /api key store unavailable/;

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

function withProductionTimer(
  deps: ReturnType<typeof createLoopbackStub>["deps"]
): ReturnType<typeof createLoopbackStub>["deps"] {
  const production: Record<string, unknown> = { ...deps };
  production.delayMs = undefined;
  production.callbackTimeoutMs = undefined;
  production.emailCallbackTimeoutMs = undefined;
  return production as ReturnType<typeof createLoopbackStub>["deps"];
}

test("a restore whose origin resolution throws settles a FAILED status, never Loading", async () => {
  const failures: DesktopAuthFailureEventInput[] = [];
  const diagnostics: string[] = [];
  const { manager, store } = createManager({
    storeName: "dsm-restore-origin-throws",
    resolveApiOrigin: () => {
      throw new Error("Origin must be a valid URL");
    },
    reportAuthFailure: (input) => failures.push(input),
    logDiagnostic: (message) => diagnostics.push(message),
  });
  store.setSession(storedRecord());

  await manager.restore();

  assert.equal(manager.getState().status, DesktopAuthStatus.RefreshFailed);
  assert.equal(store.getSession()?.refreshToken, "stored-refresh");
  assert.equal(manager.getIdentity(), null);
  assert.equal(manager.isAuthenticated(), false);
  assert.equal(await manager.getAccessToken(), null);
  assert.equal(failures[0]?.outcome, AuthOutcome.TokenRefreshFailed);
  assert.match(diagnostics[0] ?? "", ORIGIN_VALIDATION_CAUSE);
});

test("a restore whose keystore read throws settles a FAILED status, never Loading", async () => {
  const { manager, store } = createManager({
    storeName: "dsm-restore-store-throws",
  });
  store.getSession = () => {
    throw new Error("config file is not valid JSON");
  };

  await manager.restore();

  assert.equal(manager.getState().status, DesktopAuthStatus.RefreshFailed);
});

test("a post-settlement throw leaves the settled status alone", async () => {
  const diagnostics: string[] = [];
  const { manager } = createManager({
    storeName: "dsm-restore-post-settle-throw",
    logDiagnostic: (message) => diagnostics.push(message),
    existingUser: {
      hasApiKey: () => {
        throw new Error("api key store unavailable");
      },
      hasDismissedPrompt: () => false,
      persistDismissal: () => undefined,
    },
  });

  await manager.restore();

  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.match(diagnostics[0] ?? "", API_KEY_STORE_CAUSE);
});

test("a throwing auth-state subscriber neither hides the transition nor strands the status", async () => {
  const diagnostics: string[] = [];
  const seen: DesktopAuthStatus[] = [];
  const { manager } = createManager({
    storeName: "dsm-subscriber-throws",
    logDiagnostic: (message) => diagnostics.push(message),
  });
  manager.subscribe(() => {
    throw new Error("render frame destroyed");
  });
  manager.subscribe((state) => seen.push(state.status));

  await manager.restore();

  assert.deepEqual(seen, [DesktopAuthStatus.SignedOut]);
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.match(diagnostics[0] ?? "", SUBSCRIBER_CAUSE);
});

test("a loopback callback that arrives settles Authenticated with the real organization", async () => {
  const loopback = createLoopbackStub();
  const { manager } = createManager({
    browserSignIn: withProductionTimer(loopback.deps),
    storeName: "dsm-settle-success",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: true });
  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);
  assert.equal(manager.getState().organizationId, "org-1");
});

test("the production callback ceiling fires when the loopback never returns", async () => {
  nodeTestTimers.enable(["setTimeout"]);
  const loopback = createLoopbackStub();
  loopback.state.callbackGate = deferred<void>();
  const reachedWait = deferred<void>();
  loopback.state.onWait = () => reachedWait.resolve();
  const { manager } = createManager({
    browserSignIn: withProductionTimer(loopback.deps),
    storeName: "dsm-settle-ceiling",
  });

  const signIn = manager.beginBrowserSignIn();
  await reachedWait.promise;
  assert.equal(manager.getState().status, DesktopAuthStatus.AwaitingRedirect);

  let settled = false;
  const tracked = signIn.then((outcome) => {
    settled = true;
    return outcome;
  });

  nodeTestTimers.tick(DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS - 1);
  await flushMicrotasks();
  assert.equal(
    settled,
    false,
    "the sign-in must not settle one tick short of the ceiling"
  );
  assert.equal(manager.getState().status, DesktopAuthStatus.AwaitingRedirect);

  nodeTestTimers.tick(1);
  await flushMicrotasks();
  assert.equal(settled, true, "the ceiling settled the run");
  assert.deepEqual(await tracked, { ok: false, reason: "redirect_timeout" });

  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(loopback.state.redeemCalls, 0);
});

test("a retryable refresh failure still settles Authenticated, not the failed status", async () => {
  const stub = createStubClient();
  stub.setRefresh(() =>
    Promise.resolve({
      ok: false,
      error: DesktopSessionRequestError.Network,
      retryable: true,
    })
  );
  const { manager, store } = createManager({
    stub,
    storeName: "dsm-restore-retryable",
  });
  store.setSession(storedRecord());

  await manager.restore();

  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);
});

test("an unrestorable session cannot make a later failed sign-in report Authenticated", async () => {
  const loopback = createLoopbackStub();
  loopback.state.openShouldThrow = true;
  const { manager, store } = createManager({
    storeName: "dsm-restore-then-failed-signin",
    browserSignIn: loopback.deps,
    resolveApiOrigin: () => {
      throw new Error("Origin must be a valid URL");
    },
  });
  store.setSession(storedRecord());

  await manager.restore();
  assert.equal(manager.getState().status, DesktopAuthStatus.RefreshFailed);

  assert.deepEqual(await manager.beginBrowserSignIn(), {
    ok: false,
    reason: "open_failed",
  });
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(manager.isAuthenticated(), false);
});

test("sign out clears the session even when the origin resolver throws", async () => {
  const stub = createStubClient();
  let originBroken = false;
  const { manager, store } = createManager({
    stub,
    storeName: "dsm-signout-origin-throws",
    resolveApiOrigin: () => {
      if (originBroken) {
        throw new Error("Origin must be a valid URL");
      }
      return API_ORIGIN;
    },
  });
  store.setSession(storedRecord());

  await manager.restore();
  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);

  originBroken = true;
  await manager.signOut();

  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(manager.isAuthenticated(), false);
  assert.equal(store.getSession(), null);
  assert.equal(stub.calls.revoke, 0);
});
