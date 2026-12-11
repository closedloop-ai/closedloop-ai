import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { describe, expect, it, vi } from "vitest";
import {
  ConsentOutcome,
  runConsentFlow,
} from "../src/daemon/cli/cli-consent.js";
import {
  DaemonCaptureState,
  DaemonControlCommand,
  type DaemonControlRequest,
  type DaemonStatus,
} from "../src/daemon/daemon-control-protocol.js";
import { DaemonSignInState } from "../src/daemon/daemon-sign-in-status.js";
import type { ServiceControl } from "../src/daemon/service/service-control.js";

function daemonStatus(signIn: DaemonStatus["signIn"]): DaemonStatus {
  return {
    pid: 1,
    version: "0.0.0",
    startedAt: "2026-11-09T00:00:00.000Z",
    dataDir: "daemon-data",
    logPath: "daemon.log",
    signIn,
    consent: {
      sessionAnalysisAgreed: true,
      syncConsentRecorded: false,
      dataSyncLevel: DataSyncLevel.Off,
    },
    capture: {
      state: DaemonCaptureState.Ready,
      collecting: true,
      importPaused: false,
      sourcesTotal: 0,
      sourcesProcessed: 0,
    },
    cloud: { enabled: true, state: "connected", computeTargetId: null },
    sessionSync: { pendingBackfillSessions: 0, pendingIncrementalSessions: 0 },
    transcriptSync: { constructed: true, running: true },
    lanes: [],
  };
}

function consentWorld(status: DaemonStatus) {
  const sent: DaemonControlRequest[] = [];
  const control: ServiceControl = {
    ensureRunning: () => Promise.resolve(),
    stop: () => Promise.resolve(),
    request: (request) => {
      sent.push(request);
      return Promise.resolve({ ok: true, status });
    },
  };
  const prompt = vi.fn(() => Promise.resolve("1"));
  return {
    sent,
    prompt,
    deps: { control, prompt, out: () => undefined, err: () => undefined },
  };
}

const STORED_NOT_RESTORED: DaemonStatus["signIn"] = {
  state: DaemonSignInState.SignedIn,
  account: null,
  restored: false,
};

describe("CLI consent reads sign-in from the restored identity (ISS-13458)", () => {
  it("does not offer a level for a stored session the daemon has not restored", async () => {
    const world = consentWorld(daemonStatus(STORED_NOT_RESTORED));

    const outcome = await runConsentFlow(world.deps, { onlyIfMissing: false });

    expect(outcome).toBe(ConsentOutcome.Recorded);
    expect(world.prompt).not.toHaveBeenCalled();
    expect(
      world.sent.some(
        (request) => request.command === DaemonControlCommand.RecordConsent
      )
    ).toBe(false);
  });

  it("setup treats an unrestored session's level as not owed yet", async () => {
    const world = consentWorld(daemonStatus(STORED_NOT_RESTORED));

    await runConsentFlow(world.deps, { onlyIfMissing: true });

    expect(world.prompt).not.toHaveBeenCalled();
  });

  it("a daemon that omits `restored` is judged by its stored session", async () => {
    const world = consentWorld(
      daemonStatus({ state: DaemonSignInState.SignedIn, account: null })
    );

    await runConsentFlow(world.deps, { onlyIfMissing: false });

    expect(world.prompt).toHaveBeenCalledTimes(1);
    expect(world.sent.at(-1)).toMatchObject({
      command: DaemonControlCommand.RecordConsent,
    });
  });
});
