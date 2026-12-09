import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { runDataRevisionRebuild } from "../src/main/collectors/engine/data-revision-rebuild.js";
import { fakeCollector } from "./normalized-session-test-utils.js";

describe("ISS-14810 runtime rebuild failures remain owed without reboot", () => {
  test("an unmapped source with a transient parse failure stays stale for retry", async () => {
    let storedBridgeCalls = 0;
    const collector = fakeCollector("copilot", {
      sources: ["/fake/unmapped-transient-source.json"],
      sessionIdForSource: () => null,
    });

    const result = await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => [
          {
            id: "unmapped-transient-source",
            harness: "copilot",
            status: "inactive",
          },
        ],
        rebuildSessionFromParse: () => {
          throw new Error("unmapped transient source must stay stale");
        },
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
      },
      parseSource: () => Promise.reject(new Error("temporarily unreadable")),
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(storedBridgeCalls, 0);
    assert.equal(result.rebuilt, 0);
    assert.equal(result.missingSource, 0);
    assert.equal(result.parseErrors, 0);
    assert.equal(
      result.errors,
      1,
      "ISS-14810 keeps the runtime failure visible to the maintenance recheck"
    );
  });

  test("4f: Data-revision rebuild keeps mapped ordinary read failures stale for retry", async () => {
    let storedBridgeCalls = 0;
    const collector = fakeCollector("claude", {
      sources: ["/fake/mid-write.jsonl"],
      sessionIdForSource: () => "mid-write",
    });

    const result = await runDataRevisionRebuild({
      collectors: [collector],
      db: {
        listStaleRevisionSessions: async () => [
          {
            id: "mid-write",
            harness: "claude",
            status: "inactive",
          },
        ],
        rebuildSessionFromParse: () =>
          Promise.resolve({ rebuilt: true, activeRace: false }),
        rebuildComponentInvocationsFromStoredRows: () => {
          storedBridgeCalls++;
          return Promise.resolve({ rebuilt: true, activeRace: false });
        },
        deleteSessionRow: () => Promise.resolve(true),
      },
      parseSource: () =>
        Promise.reject(new Error("file changed while reading")),
      useStoredComponentInvocationRebuild: true,
    });

    assert.equal(result.parseErrors, 0);
    assert.equal(
      result.errors,
      1,
      "ISS-14810 runtime failures remain retryable without reboot"
    );
    assert.equal(result.missingSource, 0);
    assert.equal(storedBridgeCalls, 0);
  });
});
