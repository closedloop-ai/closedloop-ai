import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import type { ImportResult } from "../src/main/dashboard/agent-dashboard-db-types.js";
import { makeSession } from "./helpers/collector-manager-fixtures.js";
import { createMemoryIngestStoreProvider } from "./ingest-store-test-utils.js";

const RESULTS: Record<string, ImportResult> = {
  sealed: { skipped: false, reactivated: false, sealed: true },
  "no-revision-stamped": { skipped: true, reactivated: false },
  "seal-evicted": { skipped: false, reactivated: false, incomplete: true },
  failed: { skipped: true, reactivated: false, failed: true },
};

describe("ISS-14255: CollectorManager seal report", () => {
  it("reports only the imports whose result says the seal committed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "collector-seal-report-"));
    const sealedIds: string[] = [];
    const imported: string[] = [];
    try {
      const source = join(dir, "codex-batch.jsonl");
      const collector: HarnessCollector = {
        key: "codex",
        cacheName: "codex",
        allowUnscopedSourceAdmission: true,
        batch: true,
        watchRoots: () => [],
        watchMatch: () => true,
        listSources: () => [source],
        parse: () =>
          Promise.resolve(Object.keys(RESULTS).map((id) => makeSession(id))),
      };
      let resolveBoot: (() => void) | undefined;
      const bootComplete = new Promise<void>((resolve) => {
        resolveBoot = resolve;
      });
      const manager = new CollectorManager({
        importer: {
          importSession: (session) => {
            imported.push(session.sessionId);
            const result = RESULTS[session.sessionId];
            assert.ok(result, `unexpected session ${session.sessionId}`);
            return Promise.resolve(result);
          },
        },
        stateDir: join(dir, "state"),
        ingestStores: createMemoryIngestStoreProvider().provider,
        emit: () => undefined,
        getCollectionMode: () => "disabled",
        catchupPollMs: null,
        onBootImportComplete: () => resolveBoot?.(),
        onSessionSealed: (sessionId) => sealedIds.push(sessionId),
        collectors: [collector],
      });

      manager.start();
      await bootComplete;
      await manager.stop();

      assert.deepEqual(imported, Object.keys(RESULTS));
      assert.deepEqual(sealedIds, ["sealed"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
