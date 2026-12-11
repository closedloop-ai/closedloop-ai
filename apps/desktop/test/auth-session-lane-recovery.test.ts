import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type AuthSessionAccountIdentity,
  type AuthSessionLaneKicks,
  wireAuthSessionLaneRecovery,
} from "../src/main/agent-sync/auth-session-lane-recovery.js";

const ACCOUNT_A: AuthSessionAccountIdentity = {
  userId: "u1",
  organizationId: "o1",
};

const ACCOUNT_B: AuthSessionAccountIdentity = {
  userId: "u2",
  organizationId: "o2",
};

function makeCounters(): {
  laneKicks: AuthSessionLaneKicks;
  laneRecovery: () => number;
  credentialsRefreshed: () => number;
} {
  let laneRecovery = 0;
  let credentialsRefreshed = 0;
  return {
    laneKicks: {
      noteLaneRecoverySignal: () => {
        laneRecovery += 1;
      },
      noteCredentialsRefreshed: () => {
        credentialsRefreshed += 1;
      },
    },
    laneRecovery: () => laneRecovery,
    credentialsRefreshed: () => credentialsRefreshed,
  };
}

test("ISS-9418: a routine same-account token renewal opens NO give-up recovery door", () => {
  const counters = makeCounters();
  const recovery = wireAuthSessionLaneRecovery({
    laneKicks: counters.laneKicks,
    isShuttingDown: () => false,
    getAccountIdentity: () => ACCOUNT_A,
  });

  recovery.onAuthSessionChange();
  recovery.onAuthSessionChange();
  recovery.onAuthSessionChange();
  assert.equal(
    counters.laneRecovery(),
    0,
    "three token refreshes, no free re-arms"
  );
  assert.equal(
    counters.credentialsRefreshed(),
    3,
    "every renewal ends the environmental pacing window"
  );
});

test("ISS-9418: a genuine account switch DOES open the give-up recovery door", () => {
  let currentAccount: AuthSessionAccountIdentity | null = ACCOUNT_A;
  const counters = makeCounters();
  const recovery = wireAuthSessionLaneRecovery({
    laneKicks: counters.laneKicks,
    isShuttingDown: () => false,
    getAccountIdentity: () => currentAccount,
  });

  currentAccount = ACCOUNT_B;
  recovery.onAuthSessionChange();
  assert.equal(counters.laneRecovery(), 1, "an account switch is a door");

  currentAccount = null;
  recovery.onAuthSessionChange();
  assert.equal(counters.laneRecovery(), 2, "and so is signing out");

  recovery.onAuthSessionChange();
  assert.equal(counters.laneRecovery(), 2);
  assert.equal(
    counters.credentialsRefreshed(),
    1,
    "only the same-account tick reported a renewal"
  );
});

test("onAuthSessionChange no-ops during shutdown", () => {
  let currentAccount: AuthSessionAccountIdentity | null = ACCOUNT_A;
  const counters = makeCounters();
  const recovery = wireAuthSessionLaneRecovery({
    laneKicks: counters.laneKicks,
    isShuttingDown: () => true,
    getAccountIdentity: () => currentAccount,
  });

  recovery.onAuthSessionChange();
  currentAccount = ACCOUNT_B;
  recovery.onAuthSessionChange();

  assert.equal(counters.laneRecovery(), 0);
  assert.equal(counters.credentialsRefreshed(), 0);
});
