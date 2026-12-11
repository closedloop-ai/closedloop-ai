import assert from "node:assert/strict";
import { Harness } from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import {
  getAgentComponentDetailLocal,
  listAgentComponentsLocal,
} from "../src/main/dashboard/shared-agent-components-api.js";
import { insertUsage } from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

// ISS-14846 review: the SQL CASE counts "" and " codex" as harnesses distinct
// from "codex", so a detail read built from the CASE alone said 'both' where
// the list (which derives from the trimmed, blank-free harness set) said codex.
for (const sibling of ["", " codex"]) {
  test(`unresolved detail harness matches the list for usage harnesses "codex" and ${JSON.stringify(sibling)}`, async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      await insertUsage(prisma, {
        sessionId: "s1",
        kind: "skill",
        key: "blank-skill",
        invocations: 1,
        harness: Harness.Codex,
      });
      await insertUsage(prisma, {
        sessionId: "s2",
        kind: "skill",
        key: "blank-skill",
        invocations: 1,
        harness: sibling,
      });

      const list = await listAgentComponentsLocal(prisma, {});
      assert.equal(list.total, 1);
      const [row] = list.items;
      assert.equal(row.harness, Harness.Codex);
      assert.equal(row.harnesses, undefined);

      const detail = await getAgentComponentDetailLocal(prisma, row.slug);
      assert.ok(detail);
      assert.equal(detail.harness, row.harness);
      assert.equal(detail.harnesses, row.harnesses);
    } finally {
      await close();
    }
  });
}

test("listAgentComponentsLocal collapses a mixed-harness unresolved identity to 'both'", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    // Same unresolved identity invoked under both harnesses. `MAX(harness)`
    // would return 'codex' (lexicographically greater) and hide the claude
    // usage from a harness filter; the derivation must collapse to 'both'.
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "mixed-skill",
      invocations: 2,
      harness: Harness.Claude,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "mixed-skill",
      invocations: 3,
      harness: Harness.Codex,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    assert.equal(result.items[0].id, "skill::mixed-skill");
    assert.equal(result.items[0].harness, Harness.Both);
    // ISS-14341: a 'both' identity matches a single-harness filter only for the
    // harnesses it ran in (this one replaced the old exact-equality contract,
    // which hid it from both of them).
    assert.deepEqual(result.items[0].harnesses, [
      Harness.Claude,
      Harness.Codex,
    ]);
    const claudeFiltered = await listAgentComponentsLocal(prisma, {
      harness: Harness.Claude,
    });
    assert.equal(claudeFiltered.total, 1);
    const opencodeFiltered = await listAgentComponentsLocal(prisma, {
      harness: Harness.Opencode,
    });
    assert.equal(opencodeFiltered.total, 0);
    const bothFiltered = await listAgentComponentsLocal(prisma, {
      harness: Harness.Both,
    });
    assert.equal(bothFiltered.total, 1);
  } finally {
    await close();
  }
});
