import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, it } from "vitest";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import { mapListItem } from "../src/main/session/shared-agent-sessions-api.js";

const STARTED_AT = "2026-05-20T17:00:00.000Z";
const EPOCH_MS = 0;

function session(overrides: Partial<SyncedAgentSession>): SyncedAgentSession {
  return {
    agents: [],
    events: [],
    externalSessionId: "ses-corrupt-instants",
    startedAt: STARTED_AT,
    status: SESSION_STATUS.ACTIVE,
    tokenUsageByModel: [],
    updatedAt: STARTED_AT,
    ...overrides,
  } as SyncedAgentSession;
}

describe("mapListItem nullable instants (ISS-6455)", () => {
  it("serves null for an unparseable ended_at rather than an epoch-0 end", () => {
    const row = mapListItem(session({ endedAt: "13 o'clock" }));

    assert.equal(row.endedAt, null);
  });

  it("serves null for an unparseable awaiting_input_since rather than 1970", () => {
    const row = mapListItem(session({ awaitingInputSince: "not-a-date" }));

    assert.equal(row.awaitingInputSince, null);
  });

  it("still parses a usable value on both fields", () => {
    const endedAt = "2026-05-20T18:30:00.000Z";
    const awaitingInputSince = "2026-05-20T17:45:00.000Z";
    const row = mapListItem(session({ awaitingInputSince, endedAt }));

    assert.equal(row.endedAt?.toISOString(), endedAt);
    assert.equal(row.awaitingInputSince?.toISOString(), awaitingInputSince);
    assert.notEqual(row.endedAt?.getTime(), EPOCH_MS);
  });

  it("keeps the epoch floor on the NON-nullable started_at, which sorting relies on", () => {
    const row = mapListItem(session({ startedAt: "not-a-date" }));

    assert.equal(row.startedAt.getTime(), EPOCH_MS);
  });
});
