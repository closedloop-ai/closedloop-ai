/**
 * ISS-13459: the parity diff ignores how each side batched its items and
 * nothing else.
 */
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { describe, expect, it } from "vitest";
import {
  diffParityPayloads,
  type ParityLane,
  type ParityRequest,
} from "../scripts/daemon-desktop-parity.js";

const SESSION_A = { externalSessionId: "a", name: "first" };
const SESSION_B = { externalSessionId: "b", name: "second" };

function sessionBatch(
  batchId: string,
  sessions: readonly unknown[],
  dataSyncLevel: DataSyncLevel = DataSyncLevel.Full
): ParityRequest {
  return {
    path: "/desktop/agent-sessions/sync",
    body: {
      schemaVersion: 2,
      batchId,
      sessionCount: sessions.length,
      sessions,
      dataSyncLevel,
    },
  };
}

function lanes(sessions: ParityRequest[]): Record<ParityLane, ParityRequest[]> {
  return { sessions, components: [], invocationParts: [] };
}

describe("diffParityPayloads", () => {
  it("is clean when only the batching differs", () => {
    const desktop = lanes([sessionBatch("one", [SESSION_A, SESSION_B])]);
    const daemon = lanes([
      sessionBatch("two", [{ name: "first", externalSessionId: "a" }]),
      sessionBatch("three", [SESSION_B]),
    ]);

    expect(diffParityPayloads(desktop, daemon)).toEqual([]);
  });

  it("names the item each side sent differently", () => {
    const changed = { ...SESSION_B, name: "renamed" };
    const desktop = lanes([sessionBatch("one", [SESSION_A, SESSION_B])]);
    const daemon = lanes([sessionBatch("two", [SESSION_A, changed])]);

    expect(diffParityPayloads(desktop, daemon)).toEqual([
      {
        lane: "sessions",
        onlyDesktop: [JSON.stringify(SESSION_B)],
        onlyDaemon: [JSON.stringify(changed)],
      },
    ]);
  });

  it("reports an envelope field that differs", () => {
    const desktop = lanes([sessionBatch("one", [SESSION_A])]);
    const daemon = lanes([
      sessionBatch("two", [SESSION_A], DataSyncLevel.Metadata),
    ]);

    expect(diffParityPayloads(desktop, daemon)).toHaveLength(1);
  });
});
