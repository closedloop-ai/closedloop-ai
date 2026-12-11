import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { describe, test } from "vitest";
import { DbHostExitError } from "../src/shared/db-host-exit-error.js";
import {
  dropOnDbHostLifecycleError,
  settleFireAndForgetDbHostError,
} from "../src/shared/db-host-fire-and-forget.js";
import {
  DbHostShutdownError,
  DbHostShutdownReason,
} from "../src/shared/db-host-shutdown-error.js";
import { DbStoreOpDeadlineError } from "../src/shared/db-store-op-deadline-error.js";

const DROPPED_WRITE_LABEL = /collection-mode violation/;
const DROPPED_WRITE_REASON = /db-host exited \(code: 0\)/;
const NON_LIFECYCLE_FAILURE = /UNIQUE constraint failed/;

describe("fire-and-forget db-host writes", () => {
  test("a mid-op host exit with a restart scheduled is dropped, not propagated", () => {
    const logs: string[] = [];
    const exit = new DbHostExitError(0, true, "db-host exited (code: 0)");

    assert.doesNotThrow(() =>
      settleFireAndForgetDbHostError(exit, {
        label: "collection-mode violation",
        log: (message) => logs.push(message),
      })
    );
    assert.equal(logs.length, 1);
    assert.match(logs[0], DROPPED_WRITE_LABEL);
    assert.match(logs[0], DROPPED_WRITE_REASON);
  });

  test("a host exit with NO restart scheduled is also dropped rather than crashing the app", () => {
    const logs: string[] = [];
    const exit = new DbHostExitError(0, false, "db-host exited (code: 0)");

    assert.doesNotThrow(() =>
      settleFireAndForgetDbHostError(exit, {
        label: "pack install run end",
        log: (message) => logs.push(message),
      })
    );
    assert.equal(logs.length, 1);
  });

  test("an intentional shutdown is dropped rather than propagated", () => {
    const logs: string[] = [];
    const shutdown = new DbHostShutdownError(
      DbHostShutdownReason.Exited,
      "db-host exited (code: 0)"
    );

    assert.doesNotThrow(() =>
      settleFireAndForgetDbHostError(shutdown, {
        label: "collection-mode violation",
        log: (message) => logs.push(message),
      })
    );
    assert.equal(logs.length, 1);
  });

  test("an UNTYPED host-exit Error is dropped — handleExit does not always mint a typed class", () => {
    const logs: string[] = [];

    assert.doesNotThrow(() =>
      settleFireAndForgetDbHostError(new Error("db-host exited (code: 5)"), {
        label: "collection-mode violation",
        log: (message) => logs.push(message),
      })
    );
    assert.equal(logs.length, 1);
  });

  test("a store-op deadline failure is dropped — a write with no caller cannot retry", () => {
    const logs: string[] = [];

    assert.doesNotThrow(() =>
      settleFireAndForgetDbHostError(
        new DbStoreOpDeadlineError(
          "importer.importSession",
          3_600_000,
          3_600_001
        ),
        {
          label: "collection-mode violation",
          log: (message) => logs.push(message),
        }
      )
    );
    assert.equal(logs.length, 1);
  });

  test("a REBUILT store-op deadline failure is dropped too, across the child boundary", () => {
    const logs: string[] = [];
    const rebuilt = new Error(
      'store op "importer.importSession" did not answer within its 3600000ms deadline (3600001ms since it was posted); it may still be running and may still apply'
    );
    rebuilt.name = "DbStoreOpDeadlineError";

    assert.doesNotThrow(() =>
      settleFireAndForgetDbHostError(rebuilt, {
        label: "collection-mode violation",
        log: (message) => logs.push(message),
      })
    );
    assert.equal(logs.length, 1);
  });

  test("a NON-lifecycle failure still propagates, so real bugs stay loud", () => {
    const logs: string[] = [];

    assert.throws(
      () =>
        settleFireAndForgetDbHostError(
          new Error("UNIQUE constraint failed: collection_mode_violation.id"),
          {
            label: "collection-mode violation",
            log: (message) => logs.push(message),
          }
        ),
      NON_LIFECYCLE_FAILURE
    );
    assert.deepEqual(
      logs,
      [],
      "a non-lifecycle failure must not be logged as a dropped write"
    );
  });

  test("the promise wrapper attaches the guard, so a rejected write never goes unhandled", async () => {
    const logs: string[] = [];
    dropOnDbHostLifecycleError(
      Promise.reject(new DbHostExitError(0, true, "db-host exited (code: 0)")),
      { label: "collection-mode violation", log: (m) => logs.push(m) }
    );

    await delay(0);
    assert.equal(
      logs.length,
      1,
      "the dropped write must be logged exactly once"
    );
  });
});
