import assert from "node:assert/strict";
import fs from "node:fs";
import { afterEach, describe, test, vi } from "vitest";
import type { DaemonAuthContext } from "../src/daemon/daemon-auth-context.js";
import { canOpenBrowser } from "../src/daemon/daemon-browser.js";
import { CLI_COPY, cliWithErrorCode } from "../src/daemon/daemon-cli-copy.js";
import { runDaemonLogin } from "../src/daemon/daemon-login.js";
import {
  DaemonRevokeOutcome,
  daemonLogoutExitCode,
  runDaemonLogout,
} from "../src/daemon/daemon-logout.js";
import { DaemonSessionRuntime } from "../src/daemon/daemon-session-runtime.js";
import {
  DaemonSignInState,
  readDaemonSignInSnapshot,
  resolveDaemonSignInStatus,
  writeDaemonSignInSnapshot,
} from "../src/daemon/daemon-sign-in-status.js";
import { DaemonStillRunningError } from "../src/daemon/service/service-control.js";
import { createAccountSourceHold } from "../src/main/session/account-source-hold.js";
import { DesktopAuthStatus } from "../src/shared/contracts.js";
import {
  ACCESS_TOKEN,
  approvedPoll,
  EMAIL,
  type MemoryKeychain,
  makeDataDir,
  memoryKeychain,
  ORGANIZATION_NAME,
  openContext,
  PATHS,
  REFRESH_TOKEN,
  START_MS,
  StubDaemonApi,
  tokenBody,
} from "./helpers/daemon-auth-harness.js";

const STORE_KEY_ACCOUNT = "store-encryption-key";

type World = {
  dataDir: string;
  keychain: MemoryKeychain;
  api: StubDaemonApi;
  cli: DaemonAuthContext;
};

let dataDirs: string[] = [];

afterEach(() => {
  for (const dir of dataDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  dataDirs = [];
  vi.restoreAllMocks();
});

async function signedInWorld(): Promise<World> {
  const dataDir = makeDataDir();
  dataDirs.push(dataDir);
  const keychain = memoryKeychain();
  const api = new StubDaemonApi();
  const cli = openContext(dataDir, keychain);
  api.polls = [approvedPoll()];
  await runDaemonLogin({
    ...cli,
    print: () => undefined,
    browserAvailable: false,
    fetchImpl: api.fetchImpl,
    now: () => START_MS,
    sleep: () => Promise.resolve(),
  });
  api.requests.length = 0;
  return { dataDir, keychain, api, cli };
}

function bootDaemon(
  world: World,
  now: () => number = () => START_MS
): {
  context: DaemonAuthContext;
  runtime: DaemonSessionRuntime;
} {
  const context = openContext(world.dataDir, world.keychain);
  const runtime = new DaemonSessionRuntime({
    dataDir: context.dataDir,
    sessionStore: context.sessionStore,
    safeStorage: context.safeStorage,
    popSigner: context.identity.popSigner,
    resolveGatewayId: () => context.identity.getGatewayId(),
    resolveApiOrigin: context.resolveApiOrigin,
    fetchImpl: world.api.fetchImpl,
    now,
  });
  return { context, runtime };
}

describe("unattended restart (ISS-13455)", () => {
  test("restores the session from the keychain with no prompt and refreshes under PoP", async () => {
    const world = await signedInWorld();

    const { runtime } = bootDaemon(world);
    await runtime.restore();

    assert.equal(
      runtime.manager.getState().status,
      DesktopAuthStatus.Authenticated
    );
    assert.equal(await runtime.credentials.getAccessToken(), ACCESS_TOKEN);
    assert.equal(world.api.count(PATHS.refresh), 1);
    assert.equal(world.api.count(PATHS.start), 0);
    assert.equal(runtime.getStatus().state, DaemonSignInState.SignedIn);
    assert.equal(runtime.getStatus().account?.email, EMAIL);
  });

  test("a reload after a CLI logout and login reads the new keychain key", async () => {
    const world = await signedInWorld();
    const { runtime, context } = bootDaemon(world);
    await runtime.restore();
    await runDaemonLogout({
      ...world.cli,
      print: () => undefined,
      fetchImpl: world.api.fetchImpl,
    });
    world.api.polls = [approvedPoll()];
    await runDaemonLogin({
      ...openContext(world.dataDir, world.keychain),
      print: () => undefined,
      browserAvailable: false,
      fetchImpl: world.api.fetchImpl,
      now: () => START_MS,
      sleep: () => Promise.resolve(),
    });

    context.identity.reload();
    await runtime.reload();

    assert.equal(
      runtime.manager.getState().status,
      DesktopAuthStatus.Authenticated
    );
  });

  test("a reload of the session already held refreshes only near expiry", async () => {
    const world = await signedInWorld();
    let now = START_MS;
    const { runtime } = bootDaemon(world, () => now);
    await runtime.restore();
    assert.equal(world.api.count(PATHS.refresh), 1);

    await runtime.reload();
    await runtime.reload();
    assert.equal(world.api.count(PATHS.refresh), 1);

    now = START_MS + 900_000 - 30_000;
    await runtime.reload();
    assert.equal(world.api.count(PATHS.refresh), 2);
    assert.equal(
      runtime.manager.getState().status,
      DesktopAuthStatus.Authenticated
    );
  });

  test("a reload while the keychain refuses keeps the held session signed in", async () => {
    const world = await signedInWorld();
    const { runtime } = bootDaemon(world);
    await runtime.restore();
    world.keychain.refuse = true;

    await runtime.reload();

    assert.equal(
      runtime.manager.getState().status,
      DesktopAuthStatus.Authenticated
    );
    assert.equal(await runtime.credentials.getAccessToken(), ACCESS_TOKEN);
    assert.equal(runtime.getStatus().state, DaemonSignInState.SignedIn);
  });

  test("the rotated refresh token is what the next restart presents", async () => {
    const world = await signedInWorld();
    world.api.responders.set(PATHS.refresh, () => ({
      status: 200,
      body: tokenBody({ refreshToken: "rotated-refresh-token" }),
    }));
    await bootDaemon(world).runtime.restore();
    world.api.responders.delete(PATHS.refresh);
    world.api.requests.length = 0;

    await bootDaemon(world).runtime.restore();

    assert.equal(
      world.api.requests[0]?.body.refreshToken,
      "rotated-refresh-token"
    );
  });

  test("a network failure at boot keeps the credentials and retries on the next read", async () => {
    const world = await signedInWorld();
    world.api.responders.set(PATHS.refresh, () => ({
      status: 503,
      body: { retryable: true },
    }));
    const { runtime, context } = bootDaemon(world);

    await runtime.restore();

    assert.equal(runtime.getStatus().state, DaemonSignInState.SignedIn);
    assert.equal(context.sessionStore.hasSession(), true);
    world.api.responders.delete(PATHS.refresh);
    assert.equal(await runtime.credentials.getAccessToken(), ACCESS_TOKEN);
  });
});

describe("refresh failure (ISS-13455)", () => {
  function refuseRefresh(world: World): void {
    world.api.responders.set(PATHS.refresh, () => ({
      status: 401,
      body: { retryable: false },
    }));
  }

  test("leaves the daemon up, signed out and visible as such, with credentials gone", async () => {
    const world = await signedInWorld();
    refuseRefresh(world);
    const { runtime, context } = bootDaemon(world);

    await assert.doesNotReject(runtime.restore());

    assert.equal(
      runtime.manager.getState().status,
      DesktopAuthStatus.RefreshFailed
    );
    assert.equal(await runtime.credentials.getAccessToken(), null);
    assert.equal(context.sessionStore.hasSession(), false);
    assert.equal(
      resolveDaemonSignInStatus({ ...world.cli, now: () => START_MS }).state,
      DaemonSignInState.RefreshFailed
    );
  });

  test("a restart after it stays signed out, makes no refresh, and still says why", async () => {
    const world = await signedInWorld();
    refuseRefresh(world);
    await bootDaemon(world).runtime.restore();
    world.api.requests.length = 0;

    const second = bootDaemon(world);
    await assert.doesNotReject(second.runtime.restore());

    assert.equal(world.api.count(PATHS.refresh), 0);
    assert.equal(
      second.runtime.getStatus().state,
      DaemonSignInState.RefreshFailed
    );
  });

  test("a refused refresh mid-run clears the session without throwing into the lane", async () => {
    const world = await signedInWorld();
    const { runtime } = bootDaemon(world);
    await runtime.restore();
    refuseRefresh(world);
    runtime.manager.invalidateAccessToken();

    assert.equal(await runtime.credentials.getAccessToken(), null);
    assert.equal(runtime.getStatus().state, DaemonSignInState.RefreshFailed);
  });

  test("a later login clears the refresh failure", async () => {
    const world = await signedInWorld();
    refuseRefresh(world);
    await bootDaemon(world).runtime.restore();
    world.api.polls = [approvedPoll()];

    await runDaemonLogin({
      ...world.cli,
      print: () => undefined,
      browserAvailable: false,
      fetchImpl: world.api.fetchImpl,
      now: () => START_MS,
      sleep: () => Promise.resolve(),
    });

    assert.equal(
      resolveDaemonSignInStatus({ ...world.cli, now: () => START_MS }).state,
      DaemonSignInState.SignedIn
    );
  });
});

describe("a locked keychain at boot (ISS-13455)", () => {
  test("reads as unreadable, not signed out; keeps the session; a later restore recovers it", async () => {
    const world = await signedInWorld();
    world.keychain.refuse = true;
    const { runtime, context } = bootDaemon(world);

    await runtime.restore();

    assert.equal(
      runtime.getStatus().state,
      DaemonSignInState.CredentialsUnreadable
    );
    assert.equal(world.api.count(PATHS.refresh), 0);
    assert.equal(context.sessionStore.hasSession(), true);

    world.keychain.refuse = false;
    await runtime.restore();

    assert.equal(runtime.getStatus().state, DaemonSignInState.SignedIn);
    assert.equal(await runtime.credentials.getAccessToken(), ACCESS_TOKEN);
  });
});

describe("the daemon's device identity (ISS-13455)", () => {
  test("is stable across restarts, and restoring never regenerates the bound key", async () => {
    const world = await signedInWorld();
    const before = world.cli.identity.getGatewayId();
    const keyBefore = world.cli.stores.gatewaySigningKeyStore.load(before);

    const { context, runtime } = bootDaemon(world);
    await runtime.restore();

    assert.equal(context.identity.getGatewayId(), before);
    assert.deepEqual(
      context.stores.gatewaySigningKeyStore.load(before),
      keyBefore
    );
  });

  test("the signer refuses a missing key instead of minting one", async () => {
    const world = await signedInWorld();
    const { context } = bootDaemon(world);
    const gatewayId = context.identity.getGatewayId();
    context.stores.gatewaySigningKeyStore.delete(gatewayId);

    await assert.rejects(async () =>
      context.identity.popSigner({ method: "POST", pathname: PATHS.refresh })
    );
    assert.equal(
      context.stores.gatewaySigningKeyStore.load(gatewayId).ok,
      false
    );
  });
});

describe("session-only credentials (ISS-13455)", () => {
  test("lanes get the session token and never an API key, even with one stored", async () => {
    const world = await signedInWorld();
    const { context, runtime } = bootDaemon(world);
    context.stores.apiKeyStore.setApiKey("sk_live_should_not_be_used");
    await runtime.restore();

    assert.equal(runtime.credentials.getApiKey(), null);
    assert.equal(await runtime.credentials.getAccessToken(), ACCESS_TOKEN);
    assert.equal(
      runtime.credentials.getApiOrigin(),
      "https://api.closedloop.test"
    );
  });

  test("a rejected token evicts only that token, so the next read refreshes", async () => {
    const world = await signedInWorld();
    const { runtime } = bootDaemon(world);
    await runtime.restore();
    world.api.requests.length = 0;

    runtime.credentials.onUnauthorized("some-older-token");
    await runtime.credentials.getAccessToken();
    assert.equal(world.api.count(PATHS.refresh), 0);

    runtime.credentials.onUnauthorized(ACCESS_TOKEN);
    await runtime.credentials.getAccessToken();
    assert.equal(world.api.count(PATHS.refresh), 1);
  });

  test("identity lookup reads /desktop/identity with the session", async () => {
    const world = await signedInWorld();
    const { runtime } = bootDaemon(world);
    await runtime.restore();

    const identity = await runtime.fetchIdentity();

    assert.equal(identity?.email, EMAIL);
    assert.equal(identity?.organizationName, ORGANIZATION_NAME);
  });
});

describe("runDaemonLogout (ISS-13455)", () => {
  function logoutDeps(
    world: World,
    overrides: Partial<Parameters<typeof runDaemonLogout>[0]> = {}
  ) {
    const lines: string[] = [];
    return {
      lines,
      deps: {
        ...world.cli,
        print: (line: string) => lines.push(line),
        fetchImpl: world.api.fetchImpl,
        ...overrides,
      },
    };
  }

  test("revokes under PoP, then clears the session, key, keychain item and status", async () => {
    const world = await signedInWorld();
    const gatewayBefore = world.cli.identity.getGatewayId();
    const { deps, lines } = logoutDeps(world);

    const result = await runDaemonLogout(deps);

    assert.equal(result.revoke, DaemonRevokeOutcome.Revoked);
    assert.equal(daemonLogoutExitCode(result), 0);
    assert.equal(world.api.requests[0]?.body.refreshToken, REFRESH_TOKEN);
    assert.equal(world.cli.sessionStore.hasSession(), false);
    assert.equal(world.keychain.items.has(STORE_KEY_ACCOUNT), false);
    assert.equal(
      world.cli.stores.gatewaySigningKeyStore.load(gatewayBefore).ok,
      false
    );
    assert.notEqual(world.cli.identity.getGatewayId(), gatewayBefore);
    assert.equal(
      resolveDaemonSignInStatus({ ...world.cli, now: () => START_MS }).state,
      DaemonSignInState.SignedOut
    );
    assert.deepEqual(lines, [
      CLI_COPY.serverSessionRevoked,
      CLI_COPY.localCredentialsCleared,
    ]);
  });

  test("closes the signed-in account's source hold at the logout time", async () => {
    const world = await signedInWorld();
    const accountA = { userId: "user-a", organizationId: "org-a" };
    const accountB = { userId: "user-b", organizationId: "org-b" };
    const openHold = (identity: typeof accountA, now: number) =>
      createAccountSourceHold({
        cwd: world.dataDir,
        getIdentity: () => identity,
        isSignedOut: () => false,
        log: () => undefined,
        now: () => now,
      });
    openHold(accountA, START_MS).sync();
    const { deps } = logoutDeps(world, { now: () => START_MS + 1000 });

    await runDaemonLogout(deps);

    const nextAccount = openHold(accountB, START_MS + 3000);
    assert.equal(nextAccount.isHeld(START_MS + 2000), false);
    assert.equal(nextAccount.isHeld(START_MS + 500), true);
  });

  test("stops the service before reading the token it revokes", async () => {
    const world = await signedInWorld();
    const order: string[] = [];
    const { deps } = logoutDeps(world, {
      stopService: () => {
        order.push(`stop:${world.api.count(PATHS.revoke)}`);
        return Promise.resolve();
      },
    });

    await runDaemonLogout(deps);

    assert.deepEqual(order, ["stop:0"]);
    assert.equal(world.api.count(PATHS.revoke), 1);
  });

  test("a failed revoke still clears locally and reports the code", async () => {
    const world = await signedInWorld();
    world.api.responders.set(PATHS.revoke, () => ({ status: 503, body: {} }));
    const { deps, lines } = logoutDeps(world);

    const result = await runDaemonLogout(deps);

    assert.equal(result.revoke, DaemonRevokeOutcome.Failed);
    assert.equal(world.cli.sessionStore.hasSession(), false);
    assert.equal(daemonLogoutExitCode(result), 0);
    assert.equal(
      lines[0],
      cliWithErrorCode(CLI_COPY.serverSessionNotRevoked, "unavailable")
    );
  });

  test("a keychain that refuses deletion exits non-zero; a rerun finishes it", async () => {
    const world = await signedInWorld();
    world.cli.safeStorage.isEncryptionAvailable();
    world.keychain.refuse = true;
    const first = logoutDeps(world);

    const result = await runDaemonLogout(first.deps);

    assert.equal(result.localCleared, false);
    assert.equal(daemonLogoutExitCode(result), 1);
    assert.equal(world.cli.sessionStore.hasSession(), false);

    world.keychain.refuse = false;
    const rerun = await runDaemonLogout(logoutDeps(world).deps);

    assert.equal(rerun.revoke, DaemonRevokeOutcome.NotSignedIn);
    assert.equal(daemonLogoutExitCode(rerun), 0);
    assert.equal(world.keychain.items.has(STORE_KEY_ACCOUNT), false);
  });

  test("a service that will not stop exits non-zero but still clears", async () => {
    const world = await signedInWorld();
    const { deps } = logoutDeps(world, {
      stopService: () => Promise.reject(new Error("launchctl failed")),
    });

    const result = await runDaemonLogout(deps);

    assert.equal(result.serviceError, "launchctl failed");
    assert.equal(daemonLogoutExitCode(result), 1);
    assert.equal(world.cli.sessionStore.hasSession(), false);
  });

  test("a daemon that will not stop keeps its credentials: nothing revoked or cleared", async () => {
    const world = await signedInWorld();
    const { deps, lines } = logoutDeps(world, {
      stopService: () => Promise.reject(new DaemonStillRunningError()),
    });

    const result = await runDaemonLogout(deps);

    assert.equal(result.revoke, undefined);
    assert.equal(result.localCleared, false);
    assert.equal(daemonLogoutExitCode(result), 1);
    assert.equal(world.api.count(PATHS.revoke), 0);
    assert.equal(world.cli.sessionStore.hasSession(), true);
    assert.equal(world.keychain.items.has(STORE_KEY_ACCOUNT), true);
    assert.equal(lines.length, 2);
  });

  test("a login after logout declares a new device, on a new keychain key", async () => {
    const world = await signedInWorld();
    const gatewayBefore = world.cli.identity.getGatewayId();
    await runDaemonLogout(logoutDeps(world).deps);
    world.api.polls = [approvedPoll()];

    await runDaemonLogin({
      ...world.cli,
      print: () => undefined,
      browserAvailable: false,
      fetchImpl: world.api.fetchImpl,
      now: () => START_MS,
      sleep: () => Promise.resolve(),
    });

    assert.notEqual(world.api.gatewayId, gatewayBefore);
    assert.equal(
      world.cli.sessionStore.getSession()?.gatewayId,
      world.api.gatewayId
    );
    assert.equal(world.keychain.items.has(STORE_KEY_ACCOUNT), true);
  });
});

describe("the sign-in snapshot (ISS-13455)", () => {
  test("is owner-only and carries no secret", async () => {
    const world = await signedInWorld();
    const mode = fs.statSync(`${world.dataDir}/sign-in-status.json`).mode;

    assert.equal(mode % 0o1000, 0o600);
    const raw = fs.readFileSync(`${world.dataDir}/sign-in-status.json`, "utf8");
    assert.equal(raw.includes(REFRESH_TOKEN), false);
    assert.equal(raw.includes(ACCESS_TOKEN), false);
  });

  test("a corrupt file is ignored: the stored session still answers", async () => {
    const world = await signedInWorld();
    fs.writeFileSync(`${world.dataDir}/sign-in-status.json`, "{not json");

    assert.equal(readDaemonSignInSnapshot(world.dataDir), null);
    assert.deepEqual(
      resolveDaemonSignInStatus({ ...world.cli, now: () => START_MS }),
      {
        state: DaemonSignInState.SignedIn,
        account: {
          userId: "user-1",
          organizationId: "org-1",
          email: null,
          organizationName: null,
        },
      }
    );
  });

  test("a snapshot naming another account is not shown for this session", async () => {
    const world = await signedInWorld();
    writeDaemonSignInSnapshot(world.dataDir, {
      state: DaemonSignInState.SignedIn,
      account: {
        userId: "someone-else",
        organizationId: "org-1",
        email: "other@closedloop.test",
        organizationName: "Other",
      },
    });

    assert.equal(
      resolveDaemonSignInStatus({ ...world.cli, now: () => START_MS }).account
        ?.email,
      null
    );
  });
});

describe("canOpenBrowser (ISS-13455)", () => {
  const cases = [
    ["macOS desktop", "darwin", {}, true],
    ["macOS over SSH", "darwin", { SSH_CONNECTION: "1 2 3 4" }, false],
    ["Linux with X11", "linux", { DISPLAY: ":0" }, true],
    ["Linux with Wayland", "linux", { WAYLAND_DISPLAY: "wayland-0" }, true],
    ["Linux with no display", "linux", {}, false],
    [
      "Linux over SSH with X forwarding",
      "linux",
      { DISPLAY: ":10", SSH_TTY: "/dev/pts/1" },
      false,
    ],
    ["Windows", "win32", {}, false],
  ] as const;

  for (const [name, platform, env, expected] of cases) {
    test(name, () => {
      assert.equal(canOpenBrowser({ platform, env }), expected);
    });
  }
});
