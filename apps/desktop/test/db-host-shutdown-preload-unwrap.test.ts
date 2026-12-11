import assert from "node:assert/strict";
import { test } from "vitest";
import {
  DB_HOST_SHUTTING_DOWN_MESSAGE,
  DB_HOST_SHUTTING_DOWN_RESULT,
  rejectIfDbHostShuttingDown,
} from "../src/shared/db-host-shutdown-contract.js";
import { isTransientDbHostErrorMessage } from "../src/shared/transient-db-host-error.js";

const SHUTDOWN_MESSAGE_PATTERN = /shutting down; read abandoned/;

test("rejectIfDbHostShuttingDown passes a real result through", () => {
  const usage = { totalCostUsd: 12.5, sessions: 3 };
  assert.equal(
    rejectIfDbHostShuttingDown(usage),
    usage,
    "a genuine payload is returned untouched, by identity"
  );
  assert.equal(rejectIfDbHostShuttingDown(null), null);
  assert.equal(rejectIfDbHostShuttingDown(0), 0, "a real zero is still a zero");
});

test("rejectIfDbHostShuttingDown converts the sentinel to a rejection", () => {
  assert.throws(
    () => rejectIfDbHostShuttingDown({ ...DB_HOST_SHUTTING_DOWN_RESULT }),
    SHUTDOWN_MESSAGE_PATTERN,
    "the sentinel must never be handed to a caller as a value"
  );
});

test("the rejection stays TRANSIENT for the renderer's classifier", () => {
  assert.equal(
    isTransientDbHostErrorMessage("db-host exited (code: 0)"),
    true,
    "baseline: the pre-change message was transient"
  );
  assert.equal(
    isTransientDbHostErrorMessage(DB_HOST_SHUTTING_DOWN_MESSAGE),
    true,
    "so the replacement must be transient too"
  );
});
