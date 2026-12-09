import assert from "node:assert/strict";
import { AuthOutcome, AuthReason } from "@closedloop-ai/telemetry-contract/app";
import { describe, test } from "vitest";
import type { DesktopAuthFailureEventInput } from "../src/main/cloud/auth-failure-telemetry.js";
import { DesktopSessionRequestError } from "../src/main/session/desktop-session-client.js";
import type { SafeStorageLike } from "../src/main/util/electron-safe-storage.js";
import {
  createLoopbackStub,
  createManager,
  installTempRoot,
  storedRecord,
} from "./helpers/desktop-session-manager-fixtures.js";

installTempRoot();

const UNREADABLE_KEYSTORE: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(value, "utf8"),
  decryptString: () => {
    throw new Error("keystore unavailable");
  },
};

describe("ISS-6334: an unreadable session is not an ordinary sign-out", () => {
  test("a persisted session the install cannot read reports; an absent one does not", async () => {
    for (const testCase of [
      { persisted: true, expectedReports: 1 },
      { persisted: false, expectedReports: 0 },
    ]) {
      const storeName = `dsm-unreadable-${testCase.persisted}`;
      if (testCase.persisted) {
        const seed = createManager({ storeName });
        seed.store.setSession(storedRecord());
      }

      const reported: DesktopAuthFailureEventInput[] = [];
      const { manager, store } = createManager({
        storeName,
        safeStorage: UNREADABLE_KEYSTORE,
        reportAuthFailure: (input) => reported.push(input),
      });
      assert.equal(store.hasSession(), testCase.persisted);
      assert.equal(store.getSession(), null);

      await manager.restore();

      assert.equal(
        reported.length,
        testCase.expectedReports,
        `persisted=${testCase.persisted} produced ${reported.length} report(s)`
      );
      if (testCase.expectedReports === 1) {
        assert.deepEqual(reported[0], {
          outcome: AuthOutcome.TokenRefreshFailed,
          reason: AuthReason.CredentialUnreadable,
        });
      }
    }
  });
});

describe("ISS-6334: a superseded sign-in does not spend the dedupe slot", () => {
  test("a canceled redeem that fails late is not reported", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];
    const loopback = createLoopbackStub();
    loopback.state.redeemResult = {
      ok: false,
      error: DesktopSessionRequestError.Unavailable,
      retryable: true,
    };
    const { manager } = createManager({
      browserSignIn: loopback.deps,
      storeName: "dsm-auth-failure-superseded",
      reportAuthFailure: (input) => reported.push(input),
    });
    loopback.state.onRedeem = () => manager.cancelSignIn();

    const result = await manager.beginBrowserSignIn();

    assert.equal(loopback.state.redeemCalls, 1);
    assert.deepEqual(result, { ok: false, reason: "cancelled" });
    assert.deepEqual(reported, []);
  });

  test("the same failure on a live run IS reported", async () => {
    const reported: DesktopAuthFailureEventInput[] = [];
    const loopback = createLoopbackStub();
    loopback.state.redeemResult = {
      ok: false,
      error: DesktopSessionRequestError.Unavailable,
      retryable: true,
    };
    const { manager } = createManager({
      browserSignIn: loopback.deps,
      storeName: "dsm-auth-failure-live",
      reportAuthFailure: (input) => reported.push(input),
    });

    const result = await manager.beginBrowserSignIn();

    assert.deepEqual(result, { ok: false, reason: "exchange_failed" });
    assert.deepEqual(reported, [
      {
        outcome: AuthOutcome.SignInExchangeFailed,
        reason: AuthReason.ServerUnavailable,
      },
    ]);
  });
});
