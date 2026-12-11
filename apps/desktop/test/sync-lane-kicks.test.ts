import assert from "node:assert/strict";
import { test } from "vitest";
import { createAuthSessionLaneKicks } from "../src/main/agent-sync/sync-lane-kicks.js";
import type { TranscriptSyncService } from "../src/main/transcript-sync/transcript-sync-service.js";

function fakeTranscriptLane(
  onReArm: () => void,
  onSweep: () => void = () => undefined
): TranscriptSyncService {
  return {
    noteLaneRecoverySignal: () => onReArm(),
    sweepOnce: () => {
      onSweep();
      return Promise.resolve();
    },
  } as unknown as TranscriptSyncService;
}

test("the identity-change door re-arms the lane and does NOT kick it", () => {
  const calls: string[] = [];
  const kicks = createAuthSessionLaneKicks({
    agentSessionSync: {
      noteLaneRecoverySignal: () => calls.push("re-arm"),
      noteCredentialsRefreshed: () => calls.push("credentials"),
    },
    getTranscriptSync: () => null,
  });

  kicks.noteLaneRecoverySignal();

  assert.deepEqual(calls, ["re-arm"]);

  kicks.noteCredentialsRefreshed();

  assert.deepEqual(calls, ["re-arm", "credentials"]);
});

test("ISS-9884/ISS-11449: the identity-change door re-arms then sweeps the transcript lane, and a token renewal does neither", () => {
  const calls: string[] = [];
  const kicks = createAuthSessionLaneKicks({
    agentSessionSync: {
      noteLaneRecoverySignal: () => calls.push("session re-arm"),
      noteCredentialsRefreshed: () => calls.push("session credentials"),
    },
    getTranscriptSync: () =>
      fakeTranscriptLane(
        () => calls.push("transcript re-arm"),
        () => calls.push("transcript sweep")
      ),
  });

  kicks.noteLaneRecoverySignal();

  assert.deepEqual(calls, [
    "session re-arm",
    "transcript re-arm",
    "transcript sweep",
  ]);

  kicks.noteCredentialsRefreshed();

  assert.deepEqual(calls, [
    "session re-arm",
    "transcript re-arm",
    "transcript sweep",
    "session credentials",
  ]);
});

test("ISS-9884: the transcript lane is resolved per call, never a captured one", () => {
  const reArmed: string[] = [];
  let lane: TranscriptSyncService | null = fakeTranscriptLane(() =>
    reArmed.push("first")
  );
  const kicks = createAuthSessionLaneKicks({
    agentSessionSync: {
      noteLaneRecoverySignal: () => undefined,
      noteCredentialsRefreshed: () => undefined,
    },
    getTranscriptSync: () => lane,
  });

  kicks.noteLaneRecoverySignal();
  lane = fakeTranscriptLane(() => reArmed.push("second"));
  kicks.noteLaneRecoverySignal();

  assert.deepEqual(reArmed, ["first", "second"]);
});
