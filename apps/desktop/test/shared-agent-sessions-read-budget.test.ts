import assert from "node:assert/strict";
import { AgentSessionCloudSyncState } from "@repo/api/src/types/agent-session-cloud-sync-state-constants";
import { describe, test } from "vitest";
import type { SessionCursorRow } from "../src/main/agent-sync/agent-session-read-model.js";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { getSharedAgentSessions } from "../src/main/session/shared-agent-sessions-api.js";
import type { TranscriptMainBlobState } from "../src/main/transcript-sync/transcript-sync-types.js";
import {
  createFakeSource,
  cursor,
  session,
} from "./shared-agent-sessions-test-helpers.js";

const SMALL_CORPUS = 500;
const LARGE_CORPUS = 5000;

const PAGE_LIMIT = 50;

const COMPUTE_TARGET_ID = "compute-target-1";

const SIGNED_IN_STORE_OP_BUDGET = 4;

const SIGNED_IN_SOURCE_OPS = [
  "listSessionCursorPage",
  "loadSyncedSessions",
  "loadPendingOutboxIds",
];

const NO_TARGET_STORE_OP_BUDGET = 2;

const NO_TARGET_SOURCE_OPS = ["listSessionCursorPage", "loadSyncedSessions"];

function buildCorpus(size: number): {
  cursorRows: SessionCursorRow[];
  sessions: Record<string, SyncedAgentSession>;
} {
  const cursorRows: SessionCursorRow[] = [];
  const sessions: Record<string, SyncedAgentSession> = {};
  for (let index = 0; index < size; index++) {
    const id = `sess-${String(index).padStart(6, "0")}`;
    cursorRows.push(cursor(id));
    sessions[id] = session({ id, cwd: `/tmp/corpus/${id}` });
  }
  return { cursorRows, sessions };
}

function pendingIdsOf(size: number): string[] {
  return [0, 1]
    .filter((index) => index < size)
    .map((index) => `sess-${String(index).padStart(6, "0")}`);
}

function readSignedInPage(size: number) {
  const source = createFakeSource({
    ...buildCorpus(size),
    pendingOutboxIds: pendingIdsOf(size),
  });
  const transcriptReads: string[][] = [];
  const response = getSharedAgentSessions(
    source,
    { limit: PAGE_LIMIT, offset: 0 },
    {
      computeTargetId: COMPUTE_TARGET_ID,
      loadTranscriptBlobStates: (externalSessionIds) => {
        transcriptReads.push([...externalSessionIds]);
        return Promise.resolve([] as TranscriptMainBlobState[]);
      },
    }
  );
  return { response, source, transcriptReads };
}

function readNoTargetPage(size: number) {
  const source = createFakeSource(buildCorpus(size));
  return {
    response: getSharedAgentSessions(source, { limit: PAGE_LIMIT, offset: 0 }),
    source,
  };
}

function storeOpCount(read: {
  source: { calls: unknown[] };
  transcriptReads: unknown[];
}): number {
  return read.source.calls.length + read.transcriptReads.length;
}

describe("ISS-9556 — Sessions list IPC read budget", () => {
  test("costs the same store round trips at 5,000 sessions as at 500", async () => {
    const small = readSignedInPage(SMALL_CORPUS);
    const smallResponse = await small.response;
    const large = readSignedInPage(LARGE_CORPUS);
    const largeResponse = await large.response;

    assert.deepEqual(
      small.source.calls.map((call) => call.kind),
      SIGNED_IN_SOURCE_OPS
    );
    assert.deepEqual(
      large.source.calls.map((call) => call.kind),
      SIGNED_IN_SOURCE_OPS
    );
    assert.equal(storeOpCount(small), SIGNED_IN_STORE_OP_BUDGET);
    assert.equal(storeOpCount(large), SIGNED_IN_STORE_OP_BUDGET);

    assert.equal(smallResponse.total, SMALL_CORPUS);
    assert.equal(largeResponse.total, LARGE_CORPUS);
  });

  test("consults both disclosure lanes, over the page and not the corpus", async () => {
    const { response, source, transcriptReads } =
      readSignedInPage(LARGE_CORPUS);
    const page = await response;

    assert.equal(transcriptReads.length, 1);
    assert.equal(transcriptReads[0]?.length, PAGE_LIMIT);

    const outboxReads = source.calls.filter(
      (call) => call.kind === "loadPendingOutboxIds"
    );
    assert.equal(outboxReads.length, 1);
    assert.deepEqual(
      page.items.slice(0, 3).map((item) => item.cloudSyncState),
      [
        AgentSessionCloudSyncState.Pending,
        AgentSessionCloudSyncState.Pending,
        AgentSessionCloudSyncState.Synced,
      ]
    );
  });

  test("serializes the requested page, never the corpus behind it", async () => {
    const { response, source } = readSignedInPage(LARGE_CORPUS);
    const page = await response;

    assert.equal(page.items.length, PAGE_LIMIT);
    const hydrate = source.calls.find(
      (call) => call.kind === "loadSyncedSessions"
    );
    assert.equal(hydrate?.ids?.length, PAGE_LIMIT);
  });

  test("skips both disclosure lanes when there is no compute target", async () => {
    const { response, source } = readNoTargetPage(LARGE_CORPUS);
    const page = await response;

    assert.deepEqual(
      source.calls.map((call) => call.kind),
      NO_TARGET_SOURCE_OPS
    );
    assert.equal(source.calls.length, NO_TARGET_STORE_OP_BUDGET);
    assert.ok(NO_TARGET_STORE_OP_BUDGET < SIGNED_IN_STORE_OP_BUDGET);
    assert.equal(page.items[0]?.cloudSyncState, undefined);
  });
});
