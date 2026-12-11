import assert from "node:assert/strict";
import {
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DesktopSignInFraming,
  DesktopSignInMethod,
  DesktopSignInProvider,
  decodeDesktopEmailHint,
} from "@repo/api/src/types/desktop-authorize-url";
import { OnboardingAccountOutcome } from "@repo/api/src/types/onboarding-analytics.ts";
import { test } from "vitest";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import { deferred } from "./deferred.js";
import {
  API_ORIGIN,
  AUTHORIZE_REDIRECT_URI,
  createLoopbackStub,
  createManager,
  installTempRoot,
  storedRecord,
} from "./helpers/desktop-session-manager-fixtures.js";

installTempRoot();

test("beginBrowserSignIn opens the authorize URL, redeems the callback code, and authenticates", async () => {
  const loopback = createLoopbackStub();
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-ok",
  });
  const statuses: string[] = [];
  manager.subscribe((state) => statuses.push(state.status));

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: true });
  const opened = new URL(loopback.state.openCalls[0]);
  const openedParams = opened.searchParams;
  const key = DESKTOP_AUTHORIZE_QUERY_PARAMS;
  assert.equal(opened.origin, "https://app.closedloop.test");
  assert.equal(opened.pathname, "/settings/integrations/desktop/authorize");
  assert.equal(openedParams.get(key.codeChallenge), "challenge-1");
  assert.equal(openedParams.get(key.codeChallengeMethod), "S256");
  assert.equal(openedParams.get(key.state), "state-1");
  assert.equal(openedParams.get(key.redirectUri), AUTHORIZE_REDIRECT_URI);
  assert.equal(openedParams.get(key.gatewayId), "gateway-1");
  assert.equal(openedParams.get(key.deviceName), "test-machine");
  assert.equal(openedParams.get(key.bootstrapSupported), "1");

  const redeemInput = loopback.state.redeemInputs[0];
  assert.equal(redeemInput.apiOrigin, API_ORIGIN);
  assert.equal(redeemInput.code, "auth-code");
  assert.equal(redeemInput.codeVerifier, "verifier-1");
  assert.equal(redeemInput.gatewayId, "gateway-1");
  assert.equal(redeemInput.redirectUri, AUTHORIZE_REDIRECT_URI);

  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);
  assert.deepEqual(manager.getIdentity(), {
    userId: "user-1",
    organizationId: "org-1",
  });
  assert.equal(store.getSession()?.refreshToken, "redeemed-refresh");
  assert.equal(loopback.state.closeCalls, 1, "listener closed after success");
  assert.equal(
    loopback.state.timeoutSignal?.aborted,
    true,
    "callback-timeout timer torn down once the callback won"
  );
  assert.deepEqual(statuses, [
    DesktopAuthStatus.OpeningBrowser,
    DesktopAuthStatus.AwaitingRedirect,
    DesktopAuthStatus.Exchanging,
    DesktopAuthStatus.Authenticated,
  ]);
});

test("a bootstrap callback publishes the pending Clerk identity while awaiting organization", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: "bootstrap-code",
    state: "state-1",
    error: null,
    accountCreated: true,
    desktopBootstrap: true,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-bootstrap-awaiting-org",
  });

  assert.deepEqual(await manager.beginBrowserSignIn(), { ok: true });
  assert.deepEqual(manager.getState(), {
    status: DesktopAuthStatus.Exchanging,
    authGeneration: 0,
    userId: null,
    organizationId: null,
    accountOutcome: OnboardingAccountOutcome.Unknown,
    awaitingOrganization: true,
    pendingUserId: "clerk-user-1",
  });
});

test("a failed bootstrap exchange settles back to signed out", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: "bootstrap-code",
    state: "state-1",
    error: null,
    accountCreated: true,
    desktopBootstrap: true,
  };
  loopback.state.bootstrapRedeemResult = {
    ok: false,
    error: "invalid",
    retryable: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-bootstrap-redeem-failure",
  });

  assert.deepEqual(await manager.beginBrowserSignIn(), {
    ok: false,
    reason: "expired",
  });
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn carries the picked provider onto the opened URL", async () => {
  const loopback = createLoopbackStub();
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-provider-google",
  });

  await manager.beginBrowserSignIn(DesktopSignInProvider.Google);

  assert.equal(loopback.state.openCalls.length, 1, "browser opened once");
  const opened = new URL(loopback.state.openCalls[0] ?? "");
  assert.equal(
    opened.searchParams.get(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider),
    DesktopSignInProvider.Google
  );
});

test("beginBrowserSignIn carries the email method onto the opened URL", async () => {
  const loopback = createLoopbackStub();
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-method-email",
  });

  await manager.beginBrowserSignIn(DesktopSignInMethod.Email);

  assert.equal(loopback.state.openCalls.length, 1, "browser opened once");
  const opened = new URL(loopback.state.openCalls[0] ?? "");
  assert.equal(
    opened.searchParams.get(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider),
    DesktopSignInMethod.Email
  );
});

test("beginBrowserSignIn puts the email hint on the URL for the email method only", async () => {
  const emailRun = createLoopbackStub();
  const { manager: emailManager } = createManager({
    browserSignIn: emailRun.deps,
    storeName: "dsm-signin-email-hint",
  });
  await emailManager.beginBrowserSignIn(
    DesktopSignInMethod.Email,
    "kerensa+desktop@closedloop.ai"
  );
  const emailUrl = new URL(emailRun.state.openCalls[0] ?? "");
  assert.equal(
    decodeDesktopEmailHint(
      emailUrl.searchParams.get(DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint)
    ),
    "kerensa+desktop@closedloop.ai"
  );

  const socialRun = createLoopbackStub();
  const { manager: socialManager } = createManager({
    browserSignIn: socialRun.deps,
    storeName: "dsm-signin-social-no-hint",
  });
  await socialManager.beginBrowserSignIn(
    DesktopSignInProvider.Google,
    "kerensa+desktop@closedloop.ai"
  );
  const socialUrl = new URL(socialRun.state.openCalls[0] ?? "");
  assert.equal(
    socialUrl.searchParams.has(DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint),
    false
  );
});

test("beginBrowserSignIn puts the framing on the URL for the email method only", async () => {
  const emailRun = createLoopbackStub();
  const { manager: emailManager } = createManager({
    browserSignIn: emailRun.deps,
    storeName: "dsm-signin-email-framing",
  });
  await emailManager.beginBrowserSignIn(
    DesktopSignInMethod.Email,
    undefined,
    DesktopSignInFraming.SignIn
  );
  const emailUrl = new URL(emailRun.state.openCalls[0] ?? "");
  assert.equal(
    emailUrl.searchParams.get(DESKTOP_AUTHORIZE_QUERY_PARAMS.framing),
    DesktopSignInFraming.SignIn
  );

  const socialRun = createLoopbackStub();
  const { manager: socialManager } = createManager({
    browserSignIn: socialRun.deps,
    storeName: "dsm-signin-social-no-framing",
  });
  await socialManager.beginBrowserSignIn(
    DesktopSignInProvider.Google,
    undefined,
    DesktopSignInFraming.SignIn
  );
  const socialUrl = new URL(socialRun.state.openCalls[0] ?? "");
  assert.equal(
    socialUrl.searchParams.has(DESKTOP_AUTHORIZE_QUERY_PARAMS.framing),
    false
  );
});

test("beginBrowserSignIn opens a provider-free URL when no method was named", async () => {
  const loopback = createLoopbackStub();
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-provider-absent",
  });

  await manager.beginBrowserSignIn();

  const opened = new URL(loopback.state.openCalls[0] ?? "");
  assert.equal(
    opened.searchParams.has(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider),
    false
  );
});

test("beginBrowserSignIn returns start_failed when a resolver port throws", async () => {
  const loopback = createLoopbackStub();
  loopback.state.descriptorThrows = true;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-descriptor-throw",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "start_failed" });
  assert.equal(loopback.state.openCalls.length, 0, "browser never opened");
  assert.equal(
    manager.getState().status,
    DesktopAuthStatus.SignedOut,
    "never stranded in opening_browser"
  );
  assert.deepEqual(
    loopback.state.diagnostics,
    ["Browser sign-in failed to start: signing key unavailable"],
    "the swallowed root cause is surfaced to diagnostics"
  );
});

test("beginBrowserSignIn returns start_failed when the loopback listener won't start", async () => {
  const loopback = createLoopbackStub();
  loopback.state.listenerStartRejects = true;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-listener-fail",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "start_failed" });
  assert.equal(loopback.state.openCalls.length, 0);
  assert.deepEqual(
    loopback.state.diagnostics,
    ["Browser sign-in failed to start: port bind failed"],
    "the loopback bind failure is surfaced to diagnostics"
  );
});

test("beginBrowserSignIn returns open_failed and closes the listener when the browser can't launch", async () => {
  const loopback = createLoopbackStub();
  loopback.state.openShouldThrow = true;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-open-fail",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "open_failed" });
  assert.equal(loopback.state.closeCalls, 1, "listener closed on open failure");
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn rejects a callback whose state does not match", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: "auth-code",
    state: "wrong-state",
    error: null,
    accountCreated: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-state-mismatch",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "state_mismatch" });
  assert.equal(loopback.state.redeemCalls, 0, "no redeem on state mismatch");
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn settles as cancelled when the web consent screen reports access_denied", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: null,
    state: "state-1",
    error: "access_denied",
    accountCreated: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-denied",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "cancelled" });
  assert.equal(loopback.state.redeemCalls, 0);
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn treats an error callback carrying the WRONG state as a mismatch", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: null,
    state: "wrong-state",
    error: "access_denied",
    accountCreated: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-denied-wrong-state",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "state_mismatch" });
  assert.equal(loopback.state.redeemCalls, 0);
});

test("beginBrowserSignIn rejects a callback with no code as a state mismatch", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: null,
    state: "state-1",
    error: null,
    accountCreated: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-no-code",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "state_mismatch" });
  assert.equal(loopback.state.redeemCalls, 0);
});

test("beginBrowserSignIn times out when no loopback callback arrives", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackGate = deferred<void>();
  loopback.state.timeoutFires = true;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-timeout",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "redirect_timeout" });
  assert.equal(loopback.state.redeemCalls, 0);
  assert.equal(loopback.state.closeCalls, 1, "listener closed on timeout");
  assert.equal(
    loopback.state.waitSignal?.aborted,
    true,
    "loopback wait torn down once the timeout won"
  );
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn parks in AwaitingRedirect and authenticates when the redirect lands", async () => {
  const loopback = createLoopbackStub();
  const callback = deferred<void>();
  loopback.state.callbackGate = callback;
  const parked = deferred<void>();
  const statusWhileWaiting: string[] = [];
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-late-callback",
  });
  loopback.state.onWait = () => {
    statusWhileWaiting.push(manager.getState().status);
    parked.resolve();
  };

  const signIn = manager.beginBrowserSignIn();
  await parked.promise;

  assert.deepEqual(statusWhileWaiting, [DesktopAuthStatus.AwaitingRedirect]);
  assert.equal(loopback.state.redeemCalls, 0, "nothing redeemed while waiting");

  callback.resolve();

  assert.deepEqual(await signIn, { ok: true });
  assert.equal(loopback.state.redeemInputs[0]?.code, "auth-code");
  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);
  assert.equal(store.getSession()?.refreshToken, "redeemed-refresh");
  assert.equal(
    loopback.state.timeoutSignal?.aborted,
    true,
    "the ceiling timer is torn down once the late callback wins"
  );
});

test("beginBrowserSignIn never authenticates a loopback callback that arrives after the ceiling", async () => {
  const loopback = createLoopbackStub();
  const callback = deferred<void>();
  loopback.state.callbackGate = callback;
  loopback.state.timeoutFires = true;
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-callback-after-ceiling",
  });

  const result = await manager.beginBrowserSignIn();
  assert.deepEqual(result, { ok: false, reason: "redirect_timeout" });

  callback.resolve();
  await callback.promise;
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(loopback.state.redeemCalls, 0, "a late code is never redeemed");
  assert.equal(
    store.hasSession(),
    false,
    "no session minted after the ceiling"
  );
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(await manager.getAccessToken(), null);
  assert.equal(loopback.state.closeCalls, 1, "listener released on timeout");
  assert.equal(
    loopback.state.waitSignal?.aborted,
    true,
    "the loopback wait is torn down once the ceiling won"
  );
  assert.equal(
    loopback.state.waitCalls,
    1,
    "the loopback wait is never re-opened, so a late redirect has no listener"
  );
});

test("beginBrowserSignIn arms the email ceiling for an email pick only", async () => {
  const emailRun = createLoopbackStub();
  const { manager: emailManager } = createManager({
    browserSignIn: emailRun.deps,
    storeName: "dsm-signin-email-timeout",
  });
  await emailManager.beginBrowserSignIn(DesktopSignInMethod.Email);
  assert.deepEqual(emailRun.state.delayMsCalls, [3000]);

  const socialRun = createLoopbackStub();
  const { manager: socialManager } = createManager({
    browserSignIn: socialRun.deps,
    storeName: "dsm-signin-social-timeout",
  });
  await socialManager.beginBrowserSignIn(DesktopSignInProvider.Google);
  assert.deepEqual(socialRun.state.delayMsCalls, [1000]);

  const absentRun = createLoopbackStub();
  const { manager: absentManager } = createManager({
    browserSignIn: absentRun.deps,
    storeName: "dsm-signin-absent-timeout",
  });
  await absentManager.beginBrowserSignIn();
  assert.deepEqual(absentRun.state.delayMsCalls, [1000]);
});

test("beginBrowserSignIn maps an invalid/expired code to expired", async () => {
  const loopback = createLoopbackStub();
  loopback.state.redeemResult = {
    ok: false,
    error: "invalid",
    retryable: false,
  };
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-code-invalid",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "expired" });
  assert.equal(store.hasSession(), false);
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn maps a PoP-rejected redeem to exchange_failed", async () => {
  const loopback = createLoopbackStub();
  loopback.state.redeemResult = {
    ok: false,
    error: "pop_rejected",
    retryable: false,
  };
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-redeem-pop",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "exchange_failed" });
  assert.equal(store.hasSession(), false);
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("beginBrowserSignIn is unavailable without browser sign-in ports", async () => {
  const { manager } = createManager({ storeName: "dsm-signin-unavailable" });
  const result = await manager.beginBrowserSignIn();
  assert.deepEqual(result, { ok: false, reason: "unavailable" });
});

test("beginBrowserSignIn rejects a concurrent call as already_in_progress", async () => {
  const loopback = createLoopbackStub();
  const gate = deferred<void>();
  loopback.state.callbackGate = gate;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-concurrent",
  });

  const first = manager.beginBrowserSignIn();
  const second = await manager.beginBrowserSignIn();
  assert.deepEqual(second, { ok: false, reason: "already_in_progress" });

  gate.resolve();
  assert.deepEqual(await first, { ok: true });
});

test("beginBrowserSignIn rejects when a session already exists", async () => {
  const loopback = createLoopbackStub();
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-have-session",
  });
  store.setSession(storedRecord());
  await manager.restore();
  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "already_in_progress" });
  assert.equal(loopback.state.openCalls.length, 0, "never opened a browser");
});

test("cancelSignIn frees the run slot so a later sign-in is not locked out", async () => {
  const loopback = createLoopbackStub();
  const gate = deferred<void>();
  loopback.state.callbackGate = gate;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-lockout",
  });

  const first = manager.beginBrowserSignIn();
  manager.cancelSignIn();
  loopback.state.callbackGate = undefined;
  const second = await manager.beginBrowserSignIn();

  assert.deepEqual(await first, { ok: false, reason: "cancelled" });
  assert.deepEqual(second, { ok: true });
  assert.equal(manager.getState().status, DesktopAuthStatus.Authenticated);
});

test("signOut cancels an in-flight browser sign-in", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackGate = deferred<void>();
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-signout",
  });
  let signOut: Promise<void> | undefined;
  loopback.state.onWait = () => {
    signOut = manager.signOut();
  };

  const result = await manager.beginBrowserSignIn();
  await signOut;

  assert.deepEqual(result, { ok: false, reason: "cancelled" });
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("a cancel during the redeem does not authenticate the device", async () => {
  const loopback = createLoopbackStub();
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-cancel-redeem",
  });
  loopback.state.onRedeem = () => manager.cancelSignIn();

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "cancelled" });
  assert.equal(store.hasSession(), false, "no session persisted after cancel");
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(await manager.getAccessToken(), null);
});

test("a cancel during the async listener start never opens a browser", async () => {
  const loopback = createLoopbackStub();
  const startGate = deferred<void>();
  loopback.state.listenerStartGate = startGate;
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-cancel-setup",
  });

  const first = manager.beginBrowserSignIn();
  manager.cancelSignIn();
  startGate.resolve();

  assert.deepEqual(await first, { ok: false, reason: "cancelled" });
  assert.equal(
    loopback.state.openCalls.length,
    0,
    "browser never opened for a superseded run"
  );
  assert.equal(loopback.state.redeemCalls, 0);
  assert.equal(
    loopback.state.closeCalls,
    1,
    "the listener started during setup is released"
  );
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("a thrown redeem settles to exchange_failed without stranding exchanging", async () => {
  const loopback = createLoopbackStub();
  loopback.state.redeemThrows = true;
  const statuses: string[] = [];
  const { manager, store } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-redeem-throw",
  });
  manager.subscribe((state) => statuses.push(state.status));

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "exchange_failed" });
  assert.equal(store.hasSession(), false);
  assert.ok(
    statuses.includes(DesktopAuthStatus.Exchanging),
    "entered exchanging"
  );
  assert.equal(
    statuses.at(-1),
    DesktopAuthStatus.SignedOut,
    "settled back to a resting state"
  );
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
});

test("ISS-10913: a callback reporting a created account settles as created_signed_in", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: "auth-code",
    state: "state-1",
    error: null,
    accountCreated: true,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-created",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: true });
  assert.equal(
    manager.getState().accountOutcome,
    OnboardingAccountOutcome.CreatedSignedIn
  );
});

test("ISS-10913: a callback with no creation marker settles as signed_in, not unknown", async () => {
  const loopback = createLoopbackStub();
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-existing",
  });

  await manager.beginBrowserSignIn();

  assert.equal(
    manager.getState().accountOutcome,
    OnboardingAccountOutcome.SignedIn
  );
});

test("ISS-10913: a created account whose redeem fails settles as created_logged_out", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: "auth-code",
    state: "state-1",
    error: null,
    accountCreated: true,
  };
  loopback.state.redeemResult = {
    ok: false,
    error: "invalid",
    retryable: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-created-lost",
  });

  const result = await manager.beginBrowserSignIn();

  assert.deepEqual(result, { ok: false, reason: "expired" });
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(
    manager.getState().accountOutcome,
    OnboardingAccountOutcome.CreatedLoggedOut
  );
});

test("ISS-10913: the creation fact does not survive a run that dies before its callback", async () => {
  const loopback = createLoopbackStub();
  loopback.state.callbackValue = {
    code: "auth-code",
    state: "state-1",
    error: null,
    accountCreated: true,
  };
  loopback.state.redeemResult = {
    ok: false,
    error: "invalid",
    retryable: false,
  };
  const { manager } = createManager({
    browserSignIn: loopback.deps,
    storeName: "dsm-signin-created-then-timeout",
  });
  await manager.beginBrowserSignIn();
  assert.equal(
    manager.getState().accountOutcome,
    OnboardingAccountOutcome.CreatedLoggedOut,
    "first run created an account and lost the session"
  );

  loopback.state.timeoutFires = true;
  const second = await manager.beginBrowserSignIn();

  assert.deepEqual(second, { ok: false, reason: "redirect_timeout" });
  assert.equal(manager.getState().status, DesktopAuthStatus.SignedOut);
  assert.equal(
    manager.getState().accountOutcome,
    OnboardingAccountOutcome.LoggedOut,
    "a run that never returned created nothing — the prior run's fact must not carry"
  );
});
