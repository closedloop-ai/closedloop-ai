import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createDesktopApi } from "../src/main/preload-common.js";
import { RuntimeInfoIpcChannel } from "../src/shared/runtime-info-ipc-channel.js";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
  TranscriptSyncStatus,
  type TranscriptSyncStatusSnapshot,
} from "../src/shared/transcript-sync-status-contract.js";

type Listener = (...args: never[]) => void;

function makeFakeIpc(resolveValue: unknown) {
  const invokes: Array<{ channel: string; args: unknown[] }> = [];
  return {
    invokes,
    ipc: {
      invoke: (channel: string, ...args: unknown[]) => {
        invokes.push({ channel, args });
        return Promise.resolve(resolveValue);
      },
      send: () => undefined,
      on: (_channel: string, _listener: Listener) => undefined,
      removeListener: (_channel: string, _listener: Listener) => undefined,
    },
  };
}

describe("transcript-sync status preload bridge (ISS-4719)", () => {
  test("getTranscriptSyncStatus invokes the status channel with no args", async () => {
    const snapshot: TranscriptSyncStatusSnapshot = {
      enabled: false,
      online: false,
      tierGate: TranscriptEgressGate.Denied,
      storeReady: false,
      computeTargetId: null,
      statusCounts: emptyTranscriptStatusCounts(),
    };
    const { ipc, invokes } = makeFakeIpc(snapshot);
    const api = createDesktopApi(ipc);

    await api.getTranscriptSyncStatus();

    assert.deepEqual(invokes, [
      { channel: RuntimeInfoIpcChannel.GetTranscriptSyncStatus, args: [] },
    ]);
  });

  test("getTranscriptSyncStatus returns the { enabled, online, statusCounts } snapshot verbatim", async () => {
    const snapshot: TranscriptSyncStatusSnapshot = {
      enabled: true,
      online: true,
      tierGate: TranscriptEgressGate.Allowed,
      storeReady: true,
      computeTargetId: null,
      statusCounts: {
        ...emptyTranscriptStatusCounts(),
        [TranscriptSyncStatus.Uploading]: 2,
      },
    };
    const { ipc } = makeFakeIpc(snapshot);
    const api = createDesktopApi(ipc);

    const result = await api.getTranscriptSyncStatus();

    assert.deepEqual(result, snapshot);
  });
});
