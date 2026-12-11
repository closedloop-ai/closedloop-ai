import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { DesktopDeviceSessionStatus } from "@repo/api/src/types/onboarding";
import { afterEach, beforeEach, describe, test, vi } from "vitest";

const spawnMock = vi.hoisted(() => vi.fn());

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: spawnMock,
}));

import type { DaemonAuthContext } from "../src/daemon/daemon-auth-context.js";
import {
  CLI_COPY,
  cliAccount,
  cliAccountOrganization,
  cliAccountUser,
  cliLoginFailed,
  cliSignedInAs,
  cliVerificationCode,
  cliWaitingForApproval,
} from "../src/daemon/daemon-cli-copy.js";
import {
  type DaemonLoginDeps,
  DaemonLoginExitCode,
  DaemonLoginFailure,
  DaemonLoginOutcome,
  type DaemonLoginResult,
  daemonLoginExitCode,
  runDaemonLogin,
  withInterruptSignal,
} from "../src/daemon/daemon-login.js";
import {
  DaemonSignInState,
  resolveDaemonSignInStatus,
  writeDaemonSignInSnapshot,
} from "../src/daemon/daemon-sign-in-status.js";
import {
  ACCESS_TOKEN,
  approvedPoll,
  DEVICE_SESSION_SECRET,
  EMAIL,
  EXPIRES_AT_MS,
  type MemoryKeychain,
  makeDataDir,
  memoryKeychain,
  ORGANIZATION_ID,
  ORGANIZATION_NAME,
  openContext,
  PATHS,
  pollReply,
  REFRESH_TOKEN,
  readAllFiles,
  START_MS,
  StubDaemonApi,
  startBody,
  tokenBody,
  USER_CODE,
  USER_ID,
  VERIFICATION_URL,
  WEB_ORIGIN,
} from "./helpers/daemon-auth-harness.js";

type Harness = {
  dataDir: string;
  keychain: MemoryKeychain;
  context: DaemonAuthContext;
  api: StubDaemonApi;
  timeline: string[];
  sleeps: number[];
  clock: { now: number };
  deps: DaemonLoginDeps;
};

let dataDirs: string[] = [];

function harness(overrides: Partial<DaemonLoginDeps> = {}): Harness {
  const dataDir = makeDataDir();
  dataDirs.push(dataDir);
  const keychain = memoryKeychain();
  const context = openContext(dataDir, keychain);
  const api = new StubDaemonApi();
  const timeline: string[] = [];
  const sleeps: number[] = [];
  const clock = { now: START_MS };
  const deps: DaemonLoginDeps = {
    ...context,
    print: (line) => timeline.push(line),
    browserAvailable: true,
    openBrowser: (url) => {
      timeline.push(`open ${url}`);
      return Promise.resolve(true);
    },
    fetchImpl: api.fetchImpl,
    now: () => clock.now,
    sleep: (ms) => {
      sleeps.push(ms);
      clock.now += ms;
      return Promise.resolve();
    },
    ...overrides,
  };
  return { dataDir, keychain, context, api, timeline, sleeps, clock, deps };
}

function failureOf(result: DaemonLoginResult): DaemonLoginFailure | null {
  return result.outcome === DaemonLoginOutcome.Failed ? result.failure : null;
}

beforeEach(() => {
  spawnMock.mockReset();
});

afterEach(() => {
  for (const dir of dataDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  dataDirs = [];
  vi.restoreAllMocks();
});

describe("runDaemonLogin happy path (ISS-13455)", () => {
  test("starts, polls, exchanges under PoP, stores the session and names who signed in", async () => {
    const h = harness();
    h.api.polls = [
      pollReply(DesktopDeviceSessionStatus.Pending),
      approvedPoll(),
    ];

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.equal(daemonLoginExitCode(result), DaemonLoginExitCode.Success);
    assert.deepEqual(h.api.pathsCalled(), [
      PATHS.start,
      PATHS.poll,
      PATHS.poll,
      PATHS.exchange,
      PATHS.identity,
    ]);
    assert.equal(
      h.context.sessionStore.getSession()?.gatewayId,
      h.context.identity.getGatewayId()
    );
    assert.equal(
      h.timeline.at(-1),
      cliSignedInAs(`${EMAIL} (${ORGANIZATION_NAME})`)
    );
    assert.deepEqual(
      resolveDaemonSignInStatus({ ...h.context, now: () => h.clock.now }),
      {
        state: DaemonSignInState.SignedIn,
        account: {
          userId: "user-1",
          organizationId: "org-1",
          email: EMAIL,
          organizationName: ORGANIZATION_NAME,
        },
      }
    );
  });

  test("polls at the server's interval, floored at a second", async () => {
    const h = harness();
    h.api.polls = [
      pollReply(DesktopDeviceSessionStatus.Pending),
      approvedPoll(),
    ];
    await runDaemonLogin(h.deps);
    assert.deepEqual(h.sleeps, [3000, 3000]);

    const fast = harness();
    fast.api.responders.set(PATHS.start, () => ({
      status: 200,
      body: startBody({ pollIntervalSeconds: 0.01 }),
    }));
    fast.api.polls = [pollReply(DesktopDeviceSessionStatus.Expired)];
    await runDaemonLogin(fast.deps);
    assert.deepEqual(fast.sleeps, [1000]);
  });

  test("a CLI login never refreshes: the daemon is the only process that does", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps);
    assert.equal(h.api.count(PATHS.refresh), 0);
  });

  test("an unreadable identity still signs in, naming the ids", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    h.api.responders.set(PATHS.identity, () => ({ status: 503, body: {} }));

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.equal(
      h.timeline.at(-1),
      cliSignedInAs(
        cliAccount(
          cliAccountUser(USER_ID),
          cliAccountOrganization(ORGANIZATION_ID)
        )
      )
    );
  });

  test("an already signed-in daemon makes no request and starts no second device", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps);
    h.api.requests.length = 0;

    const again = await runDaemonLogin(h.deps);

    assert.equal(again.outcome, DaemonLoginOutcome.AlreadySignedIn);
    assert.equal(daemonLoginExitCode(again), DaemonLoginExitCode.Success);
    assert.deepEqual(h.api.pathsCalled(), []);
  });

  test("a stored session past its refresh expiry logs in afresh", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps);
    h.api.requests.length = 0;
    h.api.polls = [approvedPoll()];
    h.clock.now = START_MS + 86_400_000 + 1;
    const gatewayBefore = h.context.identity.getGatewayId();
    h.api.responders.set(PATHS.start, (request) => {
      h.api.publicKeyPem = String(request.body.gatewayPublicKeyPem);
      h.api.gatewayId = String(request.body.gatewayId);
      return {
        status: 200,
        body: startBody({
          expiresAt: new Date(h.clock.now + 60_000).toISOString(),
        }),
      };
    });

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.equal(h.api.count(PATHS.exchange), 1);
    assert.notEqual(h.context.identity.getGatewayId(), gatewayBefore);
  });
});

describe("a session lost before login (ISS-13457)", () => {
  async function signedIn(): Promise<Harness> {
    const h = harness();
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps);
    h.api.requests.length = 0;
    h.api.polls = [approvedPoll()];
    return h;
  }

  test("a refused refresh logs in on a new gatewayId, so the next account never meets a 409", async () => {
    const h = await signedIn();
    const before = h.context.identity.getGatewayId();
    h.context.sessionStore.clear();
    writeDaemonSignInSnapshot(h.dataDir, {
      state: DaemonSignInState.RefreshFailed,
      account: null,
    });

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.notEqual(h.context.identity.getGatewayId(), before);
  });

  test("an ordinary first sign-in keeps its gatewayId", async () => {
    const h = harness();
    const before = h.context.identity.getGatewayId();
    h.api.polls = [approvedPoll()];

    await runDaemonLogin(h.deps);

    assert.equal(h.context.identity.getGatewayId(), before);
  });

  test("a locked keychain stops login with the session and key intact", async () => {
    const h = await signedIn();
    const before = h.context.identity.getGatewayId();
    const stored = h.context.sessionStore.getSession();
    assert.ok(stored);
    h.keychain.refuse = true;

    const result = await runDaemonLogin({
      ...h.deps,
      ...openContext(h.dataDir, h.keychain),
    });

    assert.equal(failureOf(result), DaemonLoginFailure.KeychainUnavailable);
    h.keychain.refuse = false;
    assert.equal(h.context.identity.getGatewayId(), before);
    assert.equal(h.api.count(PATHS.start), 0);
    assert.deepEqual(h.context.sessionStore.getSession(), stored);
  });
});

describe("the verification code is never skipped (ISS-13455)", () => {
  test("the code is on the terminal before the browser opens and before the first poll", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps);

    const codeLine = h.timeline.indexOf(cliVerificationCode(USER_CODE));
    const urlLine = h.timeline.indexOf(`Verification URL: ${VERIFICATION_URL}`);
    const opened = h.timeline.indexOf(`open ${VERIFICATION_URL}`);
    assert.ok(codeLine >= 0, "the code was printed");
    assert.ok(urlLine >= 0, "the URL was printed");
    assert.ok(codeLine < opened, "the code precedes the browser");
  });

  for (const [name, overrides, options] of [
    ["--no-browser", {}, { noBrowser: true }],
    ["no display", { browserAvailable: false }, {}],
    ["an opener that fails", { openBrowser: () => Promise.resolve(false) }, {}],
  ] as const) {
    test(`${name} prints the same code and URL and still completes`, async () => {
      const h = harness(overrides);
      h.api.polls = [approvedPoll()];

      const result = await runDaemonLogin(h.deps, options);

      assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
      assert.ok(h.timeline.includes(cliVerificationCode(USER_CODE)));
      assert.ok(h.timeline.includes(`Verification URL: ${VERIFICATION_URL}`));
      assert.ok(h.timeline.includes(CLI_COPY.browserNotOpened));
    });
  }

  test("--no-browser does not reach the opener", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps, { noBrowser: true });
    assert.equal(
      h.timeline.some((line) => line.startsWith("open ")),
      false
    );
  });

  for (const [name, userCode] of [
    ["absent", undefined],
    ["blank", "   "],
  ] as const) {
    test(`a start response with the code ${name} stops before the browser and before polling`, async () => {
      const h = harness();
      h.api.responders.set(PATHS.start, () => ({
        status: 200,
        body: startBody({ userCode }),
      }));

      const result = await runDaemonLogin(h.deps);

      assert.equal(
        failureOf(result),
        DaemonLoginFailure.VerificationCodeMissing
      );
      assert.equal(daemonLoginExitCode(result), DaemonLoginExitCode.Failure);
      assert.equal(h.api.count(PATHS.poll), 0);
      assert.equal(
        h.timeline.some((line) => line.startsWith("open ")),
        false
      );
    });
  }

  for (const [name, verificationUrl] of [
    ["another host", "https://evil.test/connect?code=WXYZ-1234"],
    ["a file URL", "file:///etc/passwd"],
    [
      "a different code",
      `${WEB_ORIGIN}/settings/integrations/desktop/connect?code=OTHER`,
    ],
  ] as const) {
    test(`a verification URL with ${name} is refused and never opened`, async () => {
      const h = harness();
      h.api.responders.set(PATHS.start, () => ({
        status: 200,
        body: startBody({ verificationUrl }),
      }));

      const result = await runDaemonLogin(h.deps);

      assert.equal(
        failureOf(result),
        DaemonLoginFailure.VerificationUrlRejected
      );
      assert.equal(h.api.count(PATHS.poll), 0);
      assert.equal(
        h.timeline.some((line) => line.startsWith("open ")),
        false
      );
    });
  }

  test("a terminal that cannot show the code stops the flow", async () => {
    const h = harness({
      print: () => {
        throw new Error("EPIPE");
      },
    });

    await assert.rejects(runDaemonLogin(h.deps));

    assert.equal(h.api.count(PATHS.poll), 0);
    assert.equal(h.api.count(PATHS.exchange), 0);
  });
});

describe("secrets stay out of output, logs, argv and plaintext files (ISS-13455)", () => {
  test("no device secret, token or private key reaches any sink across a full login", async () => {
    const h = harness({ browserAvailable: true, openBrowser: undefined });
    h.api.polls = [approvedPoll()];
    const argv: string[] = [];
    spawnMock.mockImplementation((file: string, args: string[]) => {
      argv.push(file, ...args);
      const child = new EventEmitter();
      Object.assign(child, { unref: () => undefined });
      queueMicrotask(() => child.emit("spawn"));
      return child;
    });
    const sink: string[] = [];
    const capture = (...values: unknown[]) => {
      sink.push(values.map(String).join(" "));
    };
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, method).mockImplementation(capture);
    }
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      sink.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
      sink.push(String(chunk));
      return true;
    });

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.deepEqual(argv.slice(1), [VERIFICATION_URL]);
    const privateKey = h.context.stores.gatewaySigningKeyStore.load(
      h.context.identity.getGatewayId()
    );
    assert.equal(privateKey.ok, true);
    const secrets = [
      DEVICE_SESSION_SECRET,
      ACCESS_TOKEN,
      REFRESH_TOKEN,
      privateKey.ok ? privateKey.keyPair.privateKeyPkcs8Pem : "unreachable",
    ];
    const surfaces = {
      terminal: h.timeline.join("\n"),
      logs: sink.join("\n"),
      argv: argv.join(" "),
      result: JSON.stringify(result),
      files: readAllFiles(h.dataDir),
    };
    for (const [surface, text] of Object.entries(surfaces)) {
      for (const secret of secrets) {
        assert.equal(
          text.includes(secret),
          false,
          `${surface} leaked a secret`
        );
      }
    }
  });
});

describe("terminal login outcomes (ISS-13455)", () => {
  test("denied exits non-zero with the reason and stores nothing", async () => {
    const h = harness();
    h.api.polls = [pollReply(DesktopDeviceSessionStatus.Denied)];

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.Denied);
    assert.equal(daemonLoginExitCode(result), DaemonLoginExitCode.Failure);
    assert.equal(h.timeline.at(-1), CLI_COPY.loginDenied);
    assert.equal(h.context.sessionStore.hasSession(), false);
  });

  test("a server-reported expiry ends the login", async () => {
    const h = harness();
    h.api.polls = [pollReply(DesktopDeviceSessionStatus.Expired)];

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.Expired);
    assert.equal(daemonLoginExitCode(result), DaemonLoginExitCode.Failure);
  });

  test("a code that runs out while pending expires, without polling past it", async () => {
    const h = harness();
    h.api.polls = [pollReply(DesktopDeviceSessionStatus.Pending)];

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.Expired);
    assert.equal(h.clock.now, EXPIRES_AT_MS);
    assert.equal(
      h.sleeps.reduce((a, b) => a + b, 0),
      EXPIRES_AT_MS - START_MS
    );
  });

  test("transient poll failures keep polling; the login still completes", async () => {
    const h = harness();
    h.api.polls = [
      { status: 503, body: { retryable: true } },
      { status: 429, body: {} },
      approvedPoll(),
    ];

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.equal(h.api.count(PATHS.poll), 3);
  });

  test("a non-retryable poll failure stops with its code", async () => {
    const h = harness();
    h.api.polls = [{ status: 401, body: { retryable: false } }];

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.PollFailed);
    assert.equal(h.api.count(PATHS.poll), 1);
    assert.equal(
      h.timeline.at(-1),
      cliLoginFailed(DaemonLoginFailure.PollFailed, "invalid")
    );
  });

  test("a failed start exits non-zero with its code", async () => {
    const h = harness();
    h.api.responders.set(PATHS.start, () => ({ status: 429, body: {} }));

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.StartFailed);
    assert.equal(
      h.timeline.at(-1),
      cliLoginFailed(DaemonLoginFailure.StartFailed, "rate_limited")
    );
  });

  test("an unparseable expiry refuses to start rather than expiring at once", async () => {
    const h = harness();
    h.api.responders.set(PATHS.start, () => ({
      status: 200,
      body: startBody({ expiresAt: "soon" }),
    }));

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.StartFailed);
    assert.equal(h.api.count(PATHS.poll), 0);
  });

  test("a locked keychain fails before any request", async () => {
    const h = harness();
    h.keychain.refuse = true;

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.KeychainUnavailable);
    assert.deepEqual(h.api.pathsCalled(), []);
  });

  test("a transient exchange failure is retried against the same approval", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    let attempts = 0;
    h.api.responders.set(PATHS.exchange, () => {
      attempts += 1;
      return attempts === 1
        ? { status: 503, body: { retryable: true } }
        : { status: 200, body: tokenBody() };
    });

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.equal(attempts, 2);
  });

  test("a consumed approval fails with its code and stores nothing", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    h.api.responders.set(PATHS.exchange, () => ({ status: 409, body: {} }));

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.ExchangeFailed);
    assert.equal(h.context.sessionStore.hasSession(), false);
  });

  test("a keychain that will not hold the session revokes it and reports failure, not sign-in", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    vi.spyOn(h.context.sessionStore, "setSession").mockImplementation(() => {
      throw new Error("write refused");
    });

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.CredentialStoreFailed);
    assert.equal(h.api.count(PATHS.revoke), 1);
    assert.equal(h.api.requests.at(-1)?.body.refreshToken, REFRESH_TOKEN);
  });
});

describe("a session that does not read back (ISS-13455)", () => {
  test("a write that silently kept nothing revokes and reports failure, not sign-in", async () => {
    const h = harness();
    h.api.polls = [approvedPoll()];
    vi.spyOn(h.context.sessionStore, "setSession").mockImplementation(
      () => undefined
    );

    const result = await runDaemonLogin(h.deps);

    assert.equal(failureOf(result), DaemonLoginFailure.CredentialStoreFailed);
    assert.equal(h.api.count(PATHS.revoke), 1);
  });
});

describe("cancellation (ISS-13455)", () => {
  test("Ctrl-C while waiting between polls stops cleanly", async () => {
    const controller = new AbortController();
    const h = harness({
      sleep: () => {
        controller.abort();
        return Promise.resolve();
      },
    });

    const result = await runDaemonLogin(h.deps, { signal: controller.signal });

    assert.equal(result.outcome, DaemonLoginOutcome.Cancelled);
    assert.equal(daemonLoginExitCode(result), DaemonLoginExitCode.Cancelled);
    assert.equal(h.api.count(PATHS.poll), 0);
    assert.equal(h.timeline.at(-1), CLI_COPY.loginCancelled);
  });

  test("Ctrl-C during an in-flight poll abandons the request", async () => {
    const controller = new AbortController();
    const h = harness();
    h.api.hangNextPoll = () => controller.abort();

    const result = await runDaemonLogin(h.deps, { signal: controller.signal });

    assert.equal(result.outcome, DaemonLoginOutcome.Cancelled);
    assert.equal(h.api.count(PATHS.exchange), 0);
  });

  test("Ctrl-C that loses the race to the exchange revokes the session it minted", async () => {
    const controller = new AbortController();
    const h = harness();
    h.api.polls = [approvedPoll()];
    h.api.responders.set(PATHS.exchange, () => {
      controller.abort();
      return { status: 200, body: tokenBody() };
    });

    const result = await runDaemonLogin(h.deps, { signal: controller.signal });

    assert.equal(result.outcome, DaemonLoginOutcome.Cancelled);
    assert.equal(h.api.count(PATHS.revoke), 1);
    assert.equal(h.context.sessionStore.hasSession(), false);
  });

  test("the real sleep wakes on abort rather than running out", async () => {
    const controller = new AbortController();
    const h = harness({ sleep: undefined, now: undefined });
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    h.api.responders.set(PATHS.start, () => ({
      status: 200,
      body: startBody({ expiresAt, pollIntervalSeconds: 3600 }),
    }));
    h.deps.print = (line) => {
      if (line === cliWaitingForApproval(expiresAt)) {
        queueMicrotask(() => controller.abort());
      }
    };

    const result = await runDaemonLogin(h.deps, { signal: controller.signal });

    assert.equal(result.outcome, DaemonLoginOutcome.Cancelled);
  });

  test("withInterruptSignal aborts on SIGINT and removes its listeners", async () => {
    const target = new EventEmitter();
    const process = target as unknown as Pick<NodeJS.Process, "once" | "off">;

    const aborted = await withInterruptSignal(
      (signal) =>
        new Promise<boolean>((resolve) => {
          signal.addEventListener("abort", () => resolve(signal.aborted));
          target.emit("SIGINT");
        }),
      process
    );

    assert.equal(aborted, true);
    assert.equal(target.listenerCount("SIGINT"), 0);
    assert.equal(target.listenerCount("SIGTERM"), 0);
  });
});

describe("the background-service hook (ISS-13455)", () => {
  test("runs only after the session is in the keychain", async () => {
    let storedAtHook = false;
    const h = harness();
    h.deps.ensureServiceRunning = () => {
      storedAtHook = h.context.sessionStore.hasSession();
      return Promise.resolve();
    };
    h.api.polls = [approvedPoll()];

    await runDaemonLogin(h.deps);

    assert.equal(storedAtHook, true);
  });

  test("also runs for an already signed-in login, so the service ends up running", async () => {
    const hook = vi.fn(() => Promise.resolve());
    const h = harness({ ensureServiceRunning: hook });
    h.api.polls = [approvedPoll()];
    await runDaemonLogin(h.deps);

    const again = await runDaemonLogin(h.deps);

    assert.equal(again.outcome, DaemonLoginOutcome.AlreadySignedIn);
    assert.equal(hook.mock.calls.length, 2);
  });

  test("does not run when login fails", async () => {
    const hook = vi.fn(() => Promise.resolve());
    const h = harness({ ensureServiceRunning: hook });
    h.api.polls = [pollReply(DesktopDeviceSessionStatus.Denied)];

    await runDaemonLogin(h.deps);

    assert.equal(hook.mock.calls.length, 0);
  });

  test("a service that will not start keeps the sign-in and exits non-zero with the reason", async () => {
    const h = harness({
      ensureServiceRunning: () => Promise.reject(new Error("launchctl failed")),
    });
    h.api.polls = [approvedPoll()];

    const result = await runDaemonLogin(h.deps);

    assert.equal(result.outcome, DaemonLoginOutcome.SignedIn);
    assert.equal(daemonLoginExitCode(result), DaemonLoginExitCode.Failure);
    assert.equal(
      h.timeline.at(-1),
      "Background service not started: launchctl failed"
    );
    assert.equal(h.context.sessionStore.hasSession(), true);
  });
});
