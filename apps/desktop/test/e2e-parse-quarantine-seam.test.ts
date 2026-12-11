import assert from "node:assert/strict";
import { test } from "vitest";
import {
  E2E_PARSE_QUARANTINE_CONFIG,
  E2E_PARSE_QUARANTINE_ENABLED_VALUE,
  E2E_PARSE_QUARANTINE_ENV,
  E2E_POISON_TRANSCRIPT_MARKER,
  E2E_POISON_WORKER_CAPABILITY_ENV,
  isE2eParseQuarantineEnabled,
  isE2ePoisonSource,
} from "../src/main/collectors/engine/e2e-parse-quarantine-seam.js";

const POISON_SOURCE = `/tmp/history/${E2E_POISON_TRANSCRIPT_MARKER}-abc.jsonl`;
const HEALTHY_SOURCE = "/tmp/history/normal-session.jsonl";
const UNPACKAGED = false;
const PACKAGED = true;

function enabledEnv(): NodeJS.ProcessEnv {
  return { [E2E_PARSE_QUARANTINE_ENV]: E2E_PARSE_QUARANTINE_ENABLED_VALUE };
}

function workerCapabilityEnv(): NodeJS.ProcessEnv {
  return {
    [E2E_POISON_WORKER_CAPABILITY_ENV]: E2E_PARSE_QUARANTINE_ENABLED_VALUE,
  };
}

test("ISS-4573: disarmed by default — a production env is a no-op", () => {
  assert.equal(isE2eParseQuarantineEnabled({}), false);
  assert.equal(isE2ePoisonSource(POISON_SOURCE, {}), false);
});

test("ISS-4573: arms ONLY on the exact enabled sentinel AND an unpackaged build", () => {
  assert.equal(isE2eParseQuarantineEnabled(enabledEnv(), UNPACKAGED), true);
  assert.equal(isE2eParseQuarantineEnabled(enabledEnv(), PACKAGED), false);
  assert.equal(isE2eParseQuarantineEnabled(enabledEnv()), false);
  assert.equal(
    isE2eParseQuarantineEnabled(
      { [E2E_PARSE_QUARANTINE_ENV]: "true" },
      UNPACKAGED
    ),
    false
  );
  assert.equal(
    isE2eParseQuarantineEnabled({ [E2E_PARSE_QUARANTINE_ENV]: "" }, UNPACKAGED),
    false
  );
  assert.equal(
    isE2eParseQuarantineEnabled(
      { [E2E_PARSE_QUARANTINE_ENV]: "0" },
      UNPACKAGED
    ),
    false
  );
});

test("ISS-4573: only a marked poison source wedges, and only with the explicit worker capability", () => {
  assert.equal(isE2ePoisonSource(POISON_SOURCE, workerCapabilityEnv()), true);
  assert.equal(isE2ePoisonSource(HEALTHY_SOURCE, workerCapabilityEnv()), false);
  assert.equal(isE2ePoisonSource(POISON_SOURCE, {}), false);
  assert.equal(isE2ePoisonSource(POISON_SOURCE, enabledEnv()), false);
});

test("ISS-4573: the injected config quarantines fast but stays a real deadline", () => {
  assert.equal(E2E_PARSE_QUARANTINE_CONFIG.parseQuarantineMaxAttempts, 1);
  assert.ok(
    E2E_PARSE_QUARANTINE_CONFIG.historicalParseTimeoutMs > 0,
    "the parse deadline stays a real, positive bound"
  );
});
