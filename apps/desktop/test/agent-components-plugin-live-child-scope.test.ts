import assert from "node:assert/strict";
import { test } from "vitest";
import {
  getAgentComponentDetailLocal,
  listAgentComponentsLocal,
} from "../src/main/dashboard/shared-agent-components-api.js";
import {
  insertComponent,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const PACK_ID = "gstack";
const LIVE_INVOKED_AT = "2026-06-05T00:00:00.000Z";
const DEAD_INVOKED_AT = "2026-06-09T00:00:00.000Z";

async function seedPluginWithTombstonedChild(
  prisma: Awaited<ReturnType<typeof openTestPrisma>>["prisma"]
): Promise<void> {
  await insertComponent(prisma, {
    id: "c-plugin",
    kind: "plugin",
    externalId: "claude|/x|gstack",
    key: PACK_ID,
    name: "GStack",
    packId: PACK_ID,
  });
  await insertComponent(prisma, {
    id: "c-child-skill",
    kind: "skill",
    externalId: "gstack-skill",
    key: "gstack-nav",
    packId: PACK_ID,
  });
  await insertComponent(prisma, {
    id: "c-child-mcp",
    kind: "mcp",
    externalId: "gstack-mcp-server",
    key: "gstack-mcp",
    packId: PACK_ID,
    uninstalledAt: "2026-07-01T00:00:00.000Z",
  });
  await insertUsage(prisma, {
    sessionId: "s1",
    kind: "skill",
    key: "gstack-nav",
    invocations: 4,
    lastInvokedAt: LIVE_INVOKED_AT,
  });
  await insertUsage(prisma, {
    sessionId: "s2",
    kind: "mcp",
    key: "gstack-mcp",
    invocations: 5,
    lastInvokedAt: DEAD_INVOKED_AT,
  });
}

test("listAgentComponentsLocal excludes a tombstoned child from its plugin's rollup", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedPluginWithTombstonedChild(prisma);

    const result = await listAgentComponentsLocal(prisma, {
      kinds: ["plugin"],
    });
    assert.equal(result.total, 1);
    const [plugin] = result.items;
    assert.equal(plugin.kind, "plugin");
    assert.equal(plugin.invocations, 4);
    assert.equal(plugin.sessions, 1);
    assert.equal(plugin.lastInvokedAt, LIVE_INVOKED_AT);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal renders a tombstoned child's invocations exactly once", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedPluginWithTombstonedChild(prisma);

    const result = await listAgentComponentsLocal(prisma, {});
    const unresolved = result.items.filter((i) => i.id === "mcp::gstack-mcp");
    assert.equal(unresolved.length, 1);
    assert.equal(unresolved[0].invocations, 5);
    const [plugin] = result.items.filter((i) => i.kind === "plugin");
    assert.equal(plugin.invocations, 4);
    assert.deepEqual(plugin.packIds, [PACK_ID]);
    const [skill] = result.items.filter((i) => i.id === "skill::gstack-nav");
    assert.deepEqual(skill.packIds, [PACK_ID]);
    assert.equal(unresolved[0].packIds, undefined);
  } finally {
    await close();
  }
});

test("a stale FK to a tombstoned child does not join a live sibling of the same identity", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: PACK_ID,
      name: "GStack",
      packId: PACK_ID,
    });
    await insertComponent(prisma, {
      id: "c-mcp-live",
      kind: "mcp",
      externalId: "gstack-mcp@device-a",
      key: "gstack-mcp",
      packId: PACK_ID,
    });
    await insertComponent(prisma, {
      id: "c-mcp-dead",
      kind: "mcp",
      externalId: "gstack-mcp@device-b",
      key: "gstack-mcp",
      packId: PACK_ID,
      uninstalledAt: "2026-07-01T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s-live",
      kind: "mcp",
      key: "gstack-mcp",
      agentComponentId: "c-mcp-live",
      invocations: 3,
      lastInvokedAt: LIVE_INVOKED_AT,
    });
    await insertUsage(prisma, {
      sessionId: "s-dead",
      kind: "mcp",
      key: "gstack-mcp",
      agentComponentId: "c-mcp-dead",
      invocations: 5,
      lastInvokedAt: DEAD_INVOKED_AT,
    });

    const result = await listAgentComponentsLocal(prisma, {
      kinds: ["plugin"],
    });
    const [plugin] = result.items;
    assert.equal(plugin.invocations, 3);
    assert.equal(plugin.lastInvokedAt, LIVE_INVOKED_AT);
  } finally {
    await close();
  }
});

test("a stale FK pins one install when a second later joins the same identity", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: PACK_ID,
      name: "GStack",
      packId: PACK_ID,
    });
    for (const id of ["c-skill-device-a", "c-skill-device-b"]) {
      await insertComponent(prisma, {
        id,
        kind: "skill",
        externalId: `gstack-nav@${id}`,
        key: "gstack-nav",
        packId: PACK_ID,
      });
    }
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      agentComponentId: "c-skill-device-a",
      invocations: 6,
      lastInvokedAt: LIVE_INVOKED_AT,
    });

    const result = await listAgentComponentsLocal(prisma, {
      kinds: ["plugin"],
    });
    const [plugin] = result.items;
    assert.equal(plugin.invocations, 6);
    assert.equal(plugin.sessions, 1);
    assert.deepEqual(plugin.packIds, [PACK_ID]);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal builds plugin usageSessions from live children only", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedPluginWithTombstonedChild(prisma);

    const detail = await getAgentComponentDetailLocal(prisma, "plugin::gstack");
    assert.ok(detail, "plugin detail should resolve");
    assert.equal(detail.kind, "plugin");
    assert.equal(detail.invocations, 4);
    assert.equal(detail.sessions, 1);
    assert.equal(detail.usageSessions.length, 1);
    assert.equal(detail.usageSessions[0].sessionId, "s1");
    assert.equal(detail.usageSessions[0].invocationCount, 4);
  } finally {
    await close();
  }
});
