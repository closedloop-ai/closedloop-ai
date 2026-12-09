import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { BoundedMap } from "@repo/lib/bounded-map";
import { describe, test } from "vitest";
import {
  resolveSessionAttributionAsync,
  type SessionAttributionResolverCache,
} from "../src/main/agent-sync/agent-session-attribution.js";
import {
  createLongLivedSessionAttributionCache,
  SESSION_ATTRIBUTION_CACHE_MAX_ENTRIES,
} from "../src/main/agent-sync/session-attribution-cache.js";

describe("long-lived session attribution cache", () => {
  test("caps every map at 4096 entries", () => {
    assert.equal(SESSION_ATTRIBUTION_CACHE_MAX_ENTRIES, 4096);
    const cache = createLongLivedSessionAttributionCache();
    for (let index = 0; index < 4096 + 50; index += 1) {
      cache.attributionByCwd.set(`/cwd-${index}`, null);
      cache.repoFullNameByPath.set(`/cwd-${index}`, null);
    }
    assert.equal(cache.attributionByCwd.size, 4096);
    assert.equal(cache.repoFullNameByPath.size, 4096);
  });

  test("the production resolver's memo writes go through the cap", async () => {
    const cache: SessionAttributionResolverCache = {
      attributionByCwd: new BoundedMap(2),
      repoFullNameByPath: new BoundedMap(2),
    };
    const root = path.join(os.tmpdir(), "iss-8611-absent-worktrees");
    const cwds = [0, 1, 2, 3, 4].map((index) =>
      path.join(root, `cwd-${index}`)
    );
    for (const cwd of cwds) {
      await resolveSessionAttributionAsync(cwd, cache);
    }
    assert.equal(cache.attributionByCwd.size, 2);
    assert.deepEqual([...cache.attributionByCwd.keys()], cwds.slice(-2));

    const reResolved = await resolveSessionAttributionAsync(cwds[0], cache);
    assert.ok(reResolved, "an evicted cwd must still resolve");
    assert.deepEqual(
      await resolveSessionAttributionAsync(cwds[0], cache),
      reResolved
    );
  });
});
