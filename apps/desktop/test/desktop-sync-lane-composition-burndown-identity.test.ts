import assert from "node:assert/strict";
import { test } from "vitest";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { buildSyncBurndownReporter } from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import type { SyncBurndownQuery } from "../src/main/database/sync-burndown-store.js";
import { fakeDesktopSyncLaneDeps } from "./fake-desktop-sync-lane-deps.js";
import { emptySample } from "./sync-burndown-reporter-harness.js";

test("the composed burn-down reporter queries the store with the signed-in identity", async () => {
  const identity = { userId: "user-1", organizationId: "org-1" };
  const queries: SyncBurndownQuery[] = [];
  const base = fakeDesktopSyncLaneDeps();
  const deps = fakeDesktopSyncLaneDeps({
    desktopSessionManager: {
      ...base.desktopSessionManager,
      getIdentity: () => identity,
    },
    getSyncSource: () => {
      const source: Pick<AgentSessionSyncSource, "readSyncBurndown"> = {
        readSyncBurndown: (query: SyncBurndownQuery) => {
          queries.push(query);
          return Promise.resolve(emptySample());
        },
      };
      return source as AgentSessionSyncSource;
    },
  });

  await buildSyncBurndownReporter(deps, () => null).sampleOnce();

  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0]?.identity, identity);
});
