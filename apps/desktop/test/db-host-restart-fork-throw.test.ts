import assert from "node:assert/strict";
import { test } from "vitest";
import { MAX_DB_HOST_RESTART_ATTEMPTS } from "../src/main/database/db-host/db-host-restart-budget.js";
import type { DbHostExitDiagnostics } from "../src/main/telemetry/telemetry-protocol.js";
import { isRecoverableDbHostExitError } from "../src/shared/db-host-exit-error.js";
import { startDbHostExitHarness } from "./helpers/db-host-exit-harness.js";

const EMFILE_MESSAGE = "spawn EMFILE";
const EXHAUSTED_LOG_RE = /restart ladder exhausted after \d+ attempt\(s\)/;
const UNAVAILABLE_RE =
  /db-host is unavailable after \d+ failed restart attempts/;
const RECOVERED_INVOKE_RESULT = 7;

function emfileOn(shouldThrow: (forkCount: number) => boolean) {
  return (forkCount: number): Error | null =>
    shouldThrow(forkCount) ? new Error(EMFILE_MESSAGE) : null;
}

test("a synchronous fork throw during a restart leaves the ladder able to recover", async () => {
  const ladder = await startDbHostExitHarness({
    forkError: emfileOn((forkCount) => forkCount === 2),
  });

  ladder.children[0].exit(1);
  await ladder.settle();
  assert.equal(
    ladder.armedRestartCount(),
    1,
    "the exit armed the ladder's first restart attempt"
  );

  ladder.runRestartBackoff();
  await ladder.settle();

  assert.equal(ladder.forkCount(), 2, "the ladder attempted the replacement");
  assert.ok(
    ladder.logs.some((line) => line.includes(EMFILE_MESSAGE)),
    `the throw was reported through the spawn-failure path; saw: ${ladder.logs.join(" | ")}`
  );
  assert.equal(
    ladder.armedRestartCount(),
    2,
    "a further attempt is armed — `restarting` was not left true with no timer"
  );

  ladder.runRestartBackoff();
  await ladder.settle();
  ladder.currentChild().ready();
  await ladder.settle();

  const invoked = ladder.client.invoke("sessions.count", []);
  await ladder.settle();
  ladder.currentChild().resolveLastInvoke(RECOVERED_INVOKE_RESULT);
  assert.equal(
    await invoked,
    RECOVERED_INVOKE_RESULT,
    "the client is serving work again on the replacement child"
  );
});

test("a ladder of synchronous fork throws ends on the monitored exhaustion event", async () => {
  const exhausted: DbHostExitDiagnostics[] = [];
  const ladder = await startDbHostExitHarness({
    forkError: emfileOn((forkCount) => forkCount > 1),
    onRestartExhausted: (event) => exhausted.push(event),
  });

  ladder.children[0].exit(1);
  await ladder.settle();
  for (let round = 0; round < MAX_DB_HOST_RESTART_ATTEMPTS * 3; round++) {
    ladder.runRestartBackoff();
    await ladder.settle();
  }

  assert.equal(
    ladder.forkCount(),
    1 + MAX_DB_HOST_RESTART_ATTEMPTS,
    "the ladder made exactly the ceiling's worth of attempts, then stopped"
  );
  assert.equal(
    exhausted.length,
    1,
    "the terminal state raised the monitored event exactly once"
  );
  assert.equal(
    exhausted[0].restartAttempts,
    MAX_DB_HOST_RESTART_ATTEMPTS,
    "the monitored event reports how many attempts were actually made"
  );
  assert.ok(
    ladder.logs.some((line) => EXHAUSTED_LOG_RE.test(line)),
    `the ladder reported giving up; saw: ${ladder.logs.join(" | ")}`
  );

  const rejection = await ladder.client.invoke("sessions.count", []).then(
    () => null,
    (error: unknown) => error
  );
  assert.ok(
    rejection instanceof Error,
    "the call rejected rather than resolved"
  );
  assert.match(rejection.message, UNAVAILABLE_RE);
  assert.equal(
    isRecoverableDbHostExitError(rejection),
    false,
    "work after exhaustion is refused as unrecoverable, not left pending"
  );
});
