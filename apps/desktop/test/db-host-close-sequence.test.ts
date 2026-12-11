import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { runDbHostCloseSequence } from "../src/main/database/db-host/db-host-close-sequence.js";

const ABANDON_MS = 50;

describe("db-host close sequence", () => {
  test("flushes the profile before the store close, which can outlive the ack budget", async () => {
    const calls: string[] = [];
    let closeStarted = false;

    const sequence = runDbHostCloseSequence({
      stopProfiling: async () => {
        await Promise.resolve();
        assert.equal(
          closeStarted,
          false,
          "the store close must not have started before the profile is flushed"
        );
        calls.push("profile");
      },
      closeDatabase: () => {
        closeStarted = true;
        calls.push("close");
        return new Promise<void>(() => {});
      },
    });

    const abandoned = Symbol("abandoned");
    const outcome = await Promise.race([
      sequence.then(() => "settled" as const),
      new Promise<typeof abandoned>((resolve) => {
        setTimeout(() => resolve(abandoned), ABANDON_MS).unref();
      }),
    ]);

    assert.equal(
      outcome,
      abandoned,
      "the store close is expected to hang in this scenario"
    );
    assert.deepEqual(
      calls,
      ["profile", "close"],
      "the profile must be flushed even though the store close never returns"
    );
  });

  test("a failing store close still resolves, so the process can exit", async () => {
    const calls: string[] = [];
    await runDbHostCloseSequence({
      stopProfiling: () => {
        calls.push("profile");
        return Promise.resolve();
      },
      closeDatabase: () => {
        calls.push("close");
        return Promise.reject(new Error("store already gone"));
      },
    });
    assert.deepEqual(calls, ["profile", "close"]);
  });

  test("a failing profile flush still closes the store, so a full disk cannot skip it", async () => {
    const calls: string[] = [];
    await runDbHostCloseSequence({
      stopProfiling: () => {
        calls.push("profile");
        return Promise.reject(new Error("ENOSPC writing dbhost.cpuprofile"));
      },
      closeDatabase: () => {
        calls.push("close");
        return Promise.resolve();
      },
    });
    assert.deepEqual(
      calls,
      ["profile", "close"],
      "the store close must run even when the profile write throws"
    );
  });

  test("resolves with neither step wired (profiling off, store never opened)", async () => {
    await runDbHostCloseSequence({});
  });
});
