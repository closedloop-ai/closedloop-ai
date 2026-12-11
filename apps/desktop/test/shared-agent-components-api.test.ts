import assert from "node:assert/strict";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { test } from "vitest";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { rawKeyInClause } from "../src/main/dashboard/hash-scope-predicates.js";
import {
  coerceAgentComponentFilters,
  getAgentComponentDetailLocal,
  listAgentComponentsLocal,
  matchingUsageRawKeys,
} from "../src/main/dashboard/shared-agent-components-api.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

import {
  type InvocationSeed,
  insertComponent,
  insertInvocations,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import { fakeLocCostSource } from "./shared-agent-components-loc-cost-source.js";

test("listAgentComponentsLocal returns real rows with usage totals", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "deep-research",
      invocations: 3,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "deep-research",
      invocations: 2,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    assert.equal(result.items.length, 1);
    const item = result.items[0];

    assert.equal(item.id, "skill::deep-research");
    assert.equal(item.name, "deep-research");
    assert.equal(item.kind, "skill");
    assert.equal(item.invocations, 5);
    assert.equal(item.sessions, 2);
  } finally {
    await close();
  }
});

const HASH_A = `${"a".repeat(64)}`;
const HASH_B = `${"b".repeat(64)}`;

test("listAgentComponentsLocal collapses same-named components with distinct content hashes into ONE canonical family row (FEA-4267)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-a",
      kind: "skill",
      externalId: "ext-a",
      key: "code-review",
      contentHash: HASH_A,
    });
    await insertComponent(prisma, {
      id: "c-b",
      kind: "skill",
      externalId: "ext-b",
      key: "code-review",
      contentHash: HASH_B,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    assert.equal(result.items.length, 1);
    const [item] = result.items;

    assert.equal(item.id, `skill::${HASH_A}`);
    assert.equal(item.slug, `skill::${HASH_A}`);
    assert.equal(item.versionCount, 2);
    assert.equal(item.versionId, undefined);
    assert.equal(item.fingerprint, undefined);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal attributes versioned usage to the MATCHING version bucket BEFORE collapse, so the family total is not doubled (FEA-3982 whitlockk / FEA-4267)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-a",
      kind: "skill",
      externalId: "ext-a",
      key: "code-review",
      contentHash: HASH_A,
    });
    await insertComponent(prisma, {
      id: "c-b",
      kind: "skill",
      externalId: "ext-b",
      key: "code-review",
      contentHash: HASH_B,
    });
    await insertUsage(prisma, {
      sessionId: "s-a",
      kind: "skill",
      key: "code-review",
      invocations: 4,
      versionHash: HASH_A,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    const [item] = result.items;
    assert.equal(item.versionCount, 2);

    assert.equal(item.invocations, 4);
    assert.equal(item.sessions, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal surfaces usage whose carried hash predates the current inventory hash (FEA-3982 whitlockk — hash-at-invocation != current)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-b",
      kind: "skill",
      externalId: "ext-b",
      key: "code-review",
      contentHash: HASH_B,
    });
    await insertUsage(prisma, {
      sessionId: "s-old",
      kind: "skill",
      key: "code-review",
      invocations: 7,
      versionHash: HASH_A,
    });
    await insertUsage(prisma, {
      sessionId: "s-new",
      kind: "skill",
      key: "code-review",
      invocations: 2,
      versionHash: HASH_B,
    });

    const result = await listAgentComponentsLocal(prisma, {});

    assert.equal(result.total, 1);
    const [item] = result.items;
    assert.equal(item.versionCount, 2);
    assert.equal(item.invocations, 9);
    assert.equal(item.sessions, 2);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal keeps hash-less usage OFF the versioned sibling before collapse, so the family total is not doubled (FEA-3982 skew-safe / FEA-4267)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-a",
      kind: "skill",
      externalId: "ext-a",
      key: "code-review",
      contentHash: HASH_A,
    });
    await insertComponent(prisma, {
      id: "c-legacy",
      kind: "skill",
      externalId: "ext-legacy",
      key: "code-review",
      contentHash: null,
    });
    await insertUsage(prisma, {
      sessionId: "s-legacy",
      kind: "skill",
      key: "code-review",
      invocations: 5,
      versionHash: null,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    const [item] = result.items;
    assert.equal(item.versionCount, 2);
    assert.equal(item.invocations, 5);
    assert.equal(item.sessions, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal keeps a hash-less legacy row as a single unversioned row (FEA-3982 skew-safe)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-legacy-1",
      kind: "skill",
      externalId: "ext-1",
      key: "legacy-skill",
      contentHash: null,
    });
    await insertComponent(prisma, {
      id: "c-legacy-2",
      kind: "skill",
      externalId: "ext-2",
      key: "legacy-skill",
      contentHash: null,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    const item = result.items[0];
    assert.equal(item.id, "skill::legacy-skill");

    assert.equal(item.versionId, undefined);
    assert.equal(item.fingerprint, undefined);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal populates lastInvokedAt from max usage recency, distinct from lastSeenAt (FEA-3310)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "deep-research",
      invocations: 3,
      lastInvokedAt: "2026-06-04T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "deep-research",
      invocations: 2,
      lastInvokedAt: "2026-06-09T00:00:00.000Z",
    });

    const result = await listAgentComponentsLocal(prisma, {});
    const item = result.items[0];

    assert.equal(item.lastInvokedAt, "2026-06-09T00:00:00.000Z");

    assert.equal(item.lastSeenAt, "2026-06-01T00:00:00.000Z");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal omits lastInvokedAt for a component with no usage rows (FEA-3310)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "never-run",
    });

    const result = await listAgentComponentsLocal(prisma, {});
    const item = result.items[0];

    assert.equal(item.lastInvokedAt, undefined);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal sums usage across slug-colliding key variants (FEA-2998)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-sub",
      kind: "subagent",
      externalId: "ext-sub",
      key: "Reviewer",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "Reviewer",
      invocations: 3,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "subagent",
      key: "reviewer",
      invocations: 2,
    });
    await insertUsage(prisma, {
      sessionId: "s3",
      kind: "subagent",
      key: " reviewer ",
      invocations: 4,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    const item = result.items[0];
    assert.equal(item.id, "subagent::reviewer");

    assert.equal(item.invocations, 9);
    assert.equal(item.sessions, 3);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal unions sessions shared across colliding key variants (FEA-2998)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-sub",
      kind: "subagent",
      externalId: "ext-sub",
      key: "Reviewer",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "Reviewer",
      invocations: 3,
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "reviewer",
      invocations: 2,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "subagent",
      key: "reviewer",
      invocations: 4,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    const item = result.items[0];
    assert.equal(item.id, "subagent::reviewer");

    assert.equal(item.invocations, 9);

    assert.equal(item.sessions, 2);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal excludes uninstalled (tombstoned) rows", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-live",
      kind: "command",
      externalId: "ext-live",
      key: "review",
    });
    await insertComponent(prisma, {
      id: "c-dead",
      kind: "command",
      externalId: "ext-dead",
      key: "old-cmd",
      uninstalledAt: "2026-05-01T00:00:00.000Z",
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    assert.equal(result.items[0].id, "command::review");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal filters by kind and search", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });
    await insertComponent(prisma, {
      id: "c-cmd",
      kind: "command",
      externalId: "ext-cmd",
      key: "review",
    });

    const onlySkills = await listAgentComponentsLocal(prisma, {
      kinds: ["skill"],
    });
    assert.equal(onlySkills.total, 1);
    assert.equal(onlySkills.items[0].kind, "skill");

    const searched = await listAgentComponentsLocal(prisma, {
      search: "review",
    });
    assert.equal(searched.total, 1);
    assert.equal(searched.items[0].id, "command::review");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal rolls up plugin usage from child components", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });

    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-cmd",
      kind: "command",
      externalId: "gstack-cmd",
      key: "gstack-shot",
      packId: "gstack",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      invocations: 4,
      lastInvokedAt: "2026-06-05T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "command",
      key: "gstack-shot",
      invocations: 1,
      lastInvokedAt: "2026-06-07T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "command",
      key: "gstack-shot",
      invocations: 2,
      lastInvokedAt: "2026-06-06T00:00:00.000Z",
    });

    const result = await listAgentComponentsLocal(prisma, {
      kinds: ["plugin"],
    });
    assert.equal(result.total, 1);
    const plugin = result.items[0];
    assert.equal(plugin.kind, "plugin");

    assert.equal(plugin.invocations, 7);
    assert.equal(plugin.sessions, 2);

    assert.equal(plugin.lastInvokedAt, "2026-06-07T00:00:00.000Z");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal does not double-count a plugin's pack total across its version buckets (FEA-3982 whitlockk)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin-a",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
      contentHash: HASH_A,
    });
    await insertComponent(prisma, {
      id: "c-plugin-b",
      kind: "plugin",
      externalId: "claude|/y|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
      contentHash: HASH_B,
    });
    await insertComponent(prisma, {
      id: "c-child",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      invocations: 6,
    });

    const result = await listAgentComponentsLocal(prisma, {
      kinds: ["plugin"],
    });

    assert.equal(result.total, 1);
    const [plugin] = result.items;
    assert.equal(plugin.versionCount, 2);
    assert.equal(plugin.invocations, 6);
    assert.equal(plugin.sessions, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal rolls up plugin child usage across case/whitespace-variant keys", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });

    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });

    await insertComponent(prisma, {
      id: "c-child-cmd",
      kind: "command",
      externalId: "gstack-cmd",
      key: "gstack-shot",
      packId: "gstack",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "GStack-Nav",
      invocations: 4,
      lastInvokedAt: "2026-06-05T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "command",
      key: " gstack-shot ",
      invocations: 1,
      lastInvokedAt: "2026-06-07T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "command",
      key: "GSTACK-SHOT",
      invocations: 2,
      lastInvokedAt: "2026-06-06T00:00:00.000Z",
    });

    const source = fakeLocCostSource({
      s1: { loc: { added: 2000, removed: 0 }, cost: 0.5 },
      s2: { loc: { added: 0, removed: 0 }, cost: 0.5 },
    });
    const result = await listAgentComponentsLocal(
      prisma,
      { kinds: ["plugin"] },
      null,
      source
    );
    assert.equal(result.total, 1);
    const plugin = result.items[0];
    assert.equal(plugin.kind, "plugin");

    assert.equal(plugin.invocations, 7);
    assert.equal(plugin.sessions, 2);
    assert.equal(plugin.lastInvokedAt, "2026-06-07T00:00:00.000Z");

    assert.equal(plugin.locPerDollar, null);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal rolls up plugin usageSessions across case/whitespace-variant keys", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-cmd",
      kind: "command",
      externalId: "gstack-cmd",
      key: "gstack-shot",
      packId: "gstack",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "GStack-Nav",
      invocations: 4,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "command",
      key: " gstack-shot ",
      invocations: 1,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "command",
      key: "GSTACK-SHOT",
      invocations: 2,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });

    const detail = await getAgentComponentDetailLocal(prisma, "plugin::gstack");
    assert.ok(detail, "plugin detail should resolve");
    assert.equal(detail.kind, "plugin");
    assert.equal(detail.invocations, 7);
    assert.equal(detail.sessions, 2);

    assert.equal(detail.usageSessions.length, 2);
    assert.equal(detail.usageSessions[0].sessionId, "s1");
    assert.equal(detail.usageSessions[0].invocationCount, 5);
    assert.equal(detail.usageSessions[1].sessionId, "s2");
    assert.equal(detail.usageSessions[1].invocationCount, 2);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal does not fold empty-key usage into a null-key plugin child", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });

    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });

    await insertComponent(prisma, {
      id: "c-child-null",
      kind: "command",
      externalId: "gstack-nullkey",
      key: null,
      name: "gstack-orphan",
      packId: "gstack",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      invocations: 3,
      lastInvokedAt: "2026-06-05T00:00:00.000Z",
    });

    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "command",
      key: "",
      invocations: 5,
      lastInvokedAt: "2026-06-06T00:00:00.000Z",
    });

    const result = await listAgentComponentsLocal(prisma, {
      kinds: ["plugin"],
    });
    assert.equal(result.total, 1);
    const plugin = result.items[0];

    assert.equal(plugin.invocations, 3);
    assert.equal(plugin.sessions, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal reports honest-zero usage for hook/config kinds", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-hook",
      kind: "hook",
      externalId: "ext-hook",
      key: "pre-commit",
    });
    const result = await listAgentComponentsLocal(prisma, { kinds: ["hook"] });
    assert.equal(result.total, 1);

    assert.equal(result.items[0].invocations, 0);
    assert.equal(result.items[0].sessions, 0);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal surfaces a tool row as kind='tool', not coerced to config", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-tool",
      kind: "tool",
      externalId: "ext-tool",
      key: "Read",
    });
    await insertUsage(prisma, {
      sessionId: "s-tool",
      kind: "tool",
      key: "Read",
      invocations: 5,
    });

    const result = await listAgentComponentsLocal(prisma, { kinds: ["tool"] });
    assert.equal(result.total, 1, "the tool row is returned");
    assert.equal(
      result.items[0].kind,
      "tool",
      "kind stays 'tool' (not coerced to 'config')"
    );
    assert.equal(result.items[0].name, "Read");
    assert.equal(result.items[0].invocations, 5, "tool usage total surfaced");

    const asConfig = await listAgentComponentsLocal(prisma, {
      kinds: ["config"],
    });
    assert.equal(
      asConfig.total,
      0,
      "the tool row is not misclassified into the config bucket"
    );
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal paginates with limit/offset", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    for (let i = 0; i < 3; i++) {
      await insertComponent(prisma, {
        id: `c-${i}`,
        kind: "skill",
        externalId: `ext-${i}`,

        key: `${String.fromCharCode(97 + i)}-skill`,
      });
    }
    const page = await listAgentComponentsLocal(prisma, {
      limit: 2,
      offset: 0,
    });
    assert.equal(page.total, 3);
    assert.equal(page.items.length, 2);
    assert.equal(page.hasMore, true);

    const page2 = await listAgentComponentsLocal(prisma, {
      limit: 2,
      offset: 2,
    });
    assert.equal(page2.items.length, 1);
    assert.equal(page2.hasMore, false);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal attributes usageSessions to the version hash (FEA-2923)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-ver",
      kind: "skill",
      externalId: "ext-ver",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "sv1",
      kind: "skill",
      key: "deep-research",
      invocations: 4,
      versionHash: "hash-v2",
    });
    await insertUsage(prisma, {
      sessionId: "sv2",
      kind: "skill",
      key: "deep-research",
      invocations: 1,
    });

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research"
    );
    assert.ok(detail);
    const withHash = detail.usageSessions.find((u) => u.sessionId === "sv1");
    const withoutHash = detail.usageSessions.find((u) => u.sessionId === "sv2");
    assert.equal(withHash?.versionHash, "hash-v2");
    assert.equal(withoutHash?.versionHash, null);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal resolves a full detail by slug", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
      installPath: "/home/u/.claude/skills/deep-research.md",
      description: "Deep research skill",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "deep-research",
      invocations: 3,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "deep-research",
      invocations: 2,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research"
    );
    assert.ok(detail, "detail should resolve");
    assert.equal(detail.id, "skill::deep-research");
    assert.equal(detail.invocations, 5);
    assert.equal(detail.sessions, 2);

    assert.equal(detail.lastInvokedAt, "2026-06-02T00:00:00.000Z");
    assert.equal(detail.properties.format, "md");
    assert.equal(detail.prompt, "Deep research skill");

    assert.equal("invocationRows" in detail, false);

    assert.equal(detail.usageSessions.length, 2);
    assert.equal(detail.usageSessions[0].sessionId, "s1");
    assert.equal(detail.usageSessions[0].invocationCount, 3);

    assert.equal(detail.provenance.length, 1);
    assert.equal(
      detail.provenance[0].installPath,
      "/home/u/.claude/skills/deep-research.md"
    );
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal returns a bounded deterministic exact invocation page", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-read-page",
      kind: AgentComponentInvocationKind.Skill,
      externalId: "skill:read-page",
      key: "deep-research",
    });
    await insertComponent(prisma, {
      id: "c-other",
      kind: AgentComponentInvocationKind.Skill,
      externalId: "skill:other",
      key: "other",
    });
    await insertUsage(prisma, {
      sessionId: "s-read-page",
      kind: AgentComponentInvocationKind.Skill,
      key: "deep-research",
      invocations: 502,
    });
    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_component_versions
           (id, component_kind, component_key, source, content_hash, content,
            format, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
        "v-exact",
        AgentComponentInvocationKind.Skill,
        "deep-research",
        "/repo/.claude/skills/deep-research.md",
        "hash-exact",
        "Exact definition",
        "md",
        "2026-07-22T08:00:00.000Z"
      )
    );

    const invocationRows: InvocationSeed[] = [
      {
        id: "inv-event",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,

        componentKey: "legacy-deep-research",
        rawName: "Deep Research",
        normalizedName: "deep-research",
        relationship: AgentComponentInvocationRelationship.ChildSession,
        childSessionId: "child-session",
        invokedAt: "2026-07-22T12:00:00.000Z",
        sequence: 0,
        anchorKind: AgentComponentInvocationAnchorKind.Event,
        anchorValue: "event-stable-id",
        providerToolUseId: "tool-use-1",
        status: AgentComponentInvocationAttributionStatus.Matched,
        evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
        evidencePointer: {
          externalAgentId: "external-agent-1",
          parentExternalInvocationId: "parent-invocation-1",
          sourcePath: "/repo/.claude/skills/deep-research.md",
          sourceModifiedAt: "2026-07-22T11:59:00.000Z",
          capturedAt: "2026-07-22T12:00:01.000Z",
        },
        definitionHash: "hash-exact",
        normalizerContractVersion: 1,
        localComponentId: "c-read-page",
        localComponentVersionId: "v-exact",
        gitBranch: "feat/read-page",
        repositoryFullName: "closedloop-ai/closedloop-ai",
      },
      {
        id: "inv-agent",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: " Deep-Research ",
        invokedAt: "2026-07-22T11:00:00.000Z",
        sequence: 1,
        anchorKind: AgentComponentInvocationAnchorKind.Agent,
        anchorValue: "local-agent-1",
        evidencePointer: {
          externalAgentId: "external-agent-2",
          transcriptFileId: "agent-transcript-2",
        },
        status: AgentComponentInvocationAttributionStatus.Unmatched,
      },
      {
        id: "inv-user-turn",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "deep-research",
        invokedAt: "2026-07-22T10:00:00.000Z",
        sequence: 2,
        anchorKind: AgentComponentInvocationAnchorKind.UserTurn,
        anchorValue: "user-turn-1",
      },
      {
        id: "inv-timestamp",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "deep-research",
        invokedAt: "2026-07-22T09:00:00.000Z",
        sequence: 3,
        anchorKind: AgentComponentInvocationAnchorKind.Timestamp,
        anchorValue: JSON.stringify({
          timestamp: "2026-07-22T09:00:00.000Z",
          ordinal: 4,
        }),
      },
      {
        id: "inv-session",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "deep-research",
        invokedAt: "2026-07-22T08:00:00.000Z",
        sequence: 4,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: "s-read-page",
        status: AgentComponentInvocationAttributionStatus.Ambiguous,
      },
      ...Array.from({ length: 497 }, (_, index) => ({
        id: `inv-bulk-${String(index).padStart(3, "0")}`,
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "deep-research",
        invokedAt: "2026-07-22T07:00:00.000Z",
        sequence: index + 5,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: "s-read-page",
      })),

      {
        id: "inv-linked-other",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "deep-research",
        invokedAt: "2026-07-23T00:00:00.000Z",
        sequence: 1000,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: "s-read-page",
        localComponentId: "c-other",
      },
      {
        id: "inv-unlinked-other-key",
        sessionId: "s-read-page",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "other",
        invokedAt: "2026-07-23T00:00:00.000Z",
        sequence: 1001,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: "s-read-page",
      },
    ];
    await insertInvocations(prisma, invocationRows);

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research"
    );
    assert.ok(detail?.invocationRows);
    const page = detail.invocationRows;
    assert.equal(page.total, 502);
    assert.equal(page.items.length, 500);
    assert.equal(page.hasMore, true);
    assert.equal(page.unmatchedCount, 1);
    assert.equal(page.ambiguousCount, 1);
    assert.deepEqual(
      page.items.slice(0, 5).map((row) => row.id),
      [
        "inv-event",
        "inv-agent",
        "inv-user-turn",
        "inv-timestamp",
        "inv-session",
      ]
    );
    assert.ok(!page.items.some((row) => row.id === "inv-linked-other"));
    assert.ok(!page.items.some((row) => row.id === "inv-unlinked-other-key"));

    assert.deepEqual(page.items[0], {
      id: "inv-event",
      externalInvocationId: "inv-event",
      sessionId: "s-read-page",
      externalSessionId: "s-read-page",
      sourceSessionId: "s-read-page",
      childSessionId: "child-session",
      parentExternalInvocationId: "parent-invocation-1",
      externalAgentId: "external-agent-1",
      kind: AgentComponentInvocationKind.Skill,
      componentKey: "legacy-deep-research",
      rawName: "Deep Research",
      normalizedName: "deep-research",
      relationship: AgentComponentInvocationRelationship.ChildSession,
      invokedAt: "2026-07-22T12:00:00.000Z",
      sequence: 0,
      anchor: {
        kind: AgentComponentInvocationAnchorKind.Event,
        eventId: "event-stable-id",
        providerToolUseId: "tool-use-1",
      },
      providerInvocationId: "tool-use-1",
      status: AgentComponentInvocationAttributionStatus.Matched,
      evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      definitionHash: "hash-exact",
      normalizerContractVersion: 1,
      definitionVersionId: "v-exact",
      sourcePath: "/repo/.claude/skills/deep-research.md",
      sourceModifiedAt: "2026-07-22T11:59:00.000Z",
      capturedAt: "2026-07-22T12:00:01.000Z",
      repositoryFullName: "closedloop-ai/closedloop-ai",
    });
    assert.deepEqual(page.items[1].anchor, {
      kind: AgentComponentInvocationAnchorKind.Agent,
      agentId: "local-agent-1",
      externalAgentId: "external-agent-2",
      transcriptFileId: "agent-transcript-2",
    });
    assert.deepEqual(page.items[2].anchor, {
      kind: AgentComponentInvocationAnchorKind.UserTurn,
      userTurnId: "user-turn-1",
    });
    assert.deepEqual(page.items[3].anchor, {
      kind: AgentComponentInvocationAnchorKind.Timestamp,
      timestamp: "2026-07-22T09:00:00.000Z",
      ordinal: 4,
    });
    assert.deepEqual(page.items[4].anchor, {
      kind: AgentComponentInvocationAnchorKind.Session,
    });
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal adds invocation rows to unresolved usage detail", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s-unresolved-invocation",
      kind: AgentComponentInvocationKind.Skill,
      key: "ghost",
      invocations: 1,
    });
    await insertInvocations(prisma, [
      {
        id: "inv-unresolved",
        sessionId: "s-unresolved-invocation",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: " GHOST ",
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: "s-unresolved-invocation",
        status: AgentComponentInvocationAttributionStatus.Unresolved,
      },
    ]);

    const detail = await getAgentComponentDetailLocal(prisma, "skill::ghost");
    assert.ok(detail?.invocationRows);
    assert.equal(detail.invocationRows.total, 1);
    assert.equal(detail.invocationRows.items[0].id, "inv-unresolved");
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal unions usage across colliding key variants like the list path (FEA-2998)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-sub",
      kind: "subagent",
      externalId: "ext-sub",
      key: "Reviewer",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "Reviewer",
      invocations: 3,
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "reviewer",
      invocations: 2,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "subagent",
      key: " reviewer ",
      invocations: 4,
    });

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "subagent::reviewer"
    );
    assert.ok(detail, "detail should resolve");
    assert.equal(detail.id, "subagent::reviewer");

    assert.equal(detail.invocations, 9);

    assert.equal(detail.sessions, 2);

    assert.equal(detail.usageSessions.length, 2);
    const bySession = new Map(
      detail.usageSessions.map((s) => [s.sessionId, s.invocationCount])
    );
    assert.equal(bySession.get("s1"), 5);
    assert.equal(bySession.get("s2"), 4);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal hydrates sessionsTab from the invoking session ids via the sync source", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "deep-research",
      invocations: 3,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "deep-research",
      invocations: 2,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });

    const loadedIds: string[][] = [];
    const fakeSource = {
      loadSyncedSessions(ids: readonly string[]) {
        loadedIds.push([...ids]);
        return [];
      },
    } as unknown as AgentSessionSyncSource;

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research",
      "ct-local-1",
      fakeSource
    );
    assert.ok(detail, "detail should resolve");

    assert.equal(loadedIds.length, 1);
    assert.deepEqual(loadedIds[0], ["s1", "s2"]);

    assert.deepEqual(detail.sessionsTab, []);

    const noSource = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research",
      "ct-local-1"
    );
    assert.ok(noSource);
    assert.deepEqual(noSource.sessionsTab, []);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal surfaces the local compute-target id", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });

    const withTarget = await listAgentComponentsLocal(prisma, {}, "ct-local-1");
    assert.deepEqual(withTarget.items[0].computeTargetIds, ["ct-local-1"]);

    assert.deepEqual(withTarget.items[0].collaborators, []);
    assert.equal(withTarget.items[0].owner, undefined);

    const noTarget = await listAgentComponentsLocal(prisma, {});
    assert.deepEqual(noTarget.items[0].computeTargetIds, []);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal uses the compute-target id for provenance", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
      installPath: "/home/u/.claude/skills/deep-research.md",
    });
    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research",
      "ct-local-1"
    );
    assert.ok(detail, "detail should resolve");

    assert.equal(detail.provenance[0].computeTargetId, "ct-local-1");
    assert.notEqual(detail.provenance[0].computeTargetId, "c-skill");
    assert.deepEqual(detail.computeTargetIds, ["ct-local-1"]);

    const fallback = await getAgentComponentDetailLocal(
      prisma,
      "skill::deep-research"
    );
    assert.ok(fallback);
    assert.equal(fallback.provenance[0].computeTargetId, "");
    assert.notEqual(fallback.provenance[0].computeTargetId, "c-skill");
    assert.equal(
      fallback.provenance[0].installPath,
      "/home/u/.claude/skills/deep-research.md"
    );
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal builds plugin usageSessions from child usage", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-cmd",
      kind: "command",
      externalId: "gstack-cmd",
      key: "gstack-shot",
      packId: "gstack",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      invocations: 4,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "command",
      key: "gstack-shot",
      invocations: 1,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "command",
      key: "gstack-shot",
      invocations: 2,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });

    const detail = await getAgentComponentDetailLocal(prisma, "plugin::gstack");
    assert.ok(detail, "plugin detail should resolve");
    assert.equal(detail.kind, "plugin");

    assert.equal(detail.invocations, 7);
    assert.equal(detail.sessions, 2);

    assert.equal(detail.usageSessions.length, 2);
    assert.equal(detail.usageSessions[0].sessionId, "s1");
    assert.equal(detail.usageSessions[0].invocationCount, 5);
    assert.equal(detail.usageSessions[1].sessionId, "s2");
    assert.equal(detail.usageSessions[1].invocationCount, 2);
  } finally {
    await close();
  }
});

const PLUGIN_USAGE_SQL_SIGNATURE = "ac.pack_id AS pack_id";

function withQuerySpy(prisma: DesktopPrisma): {
  spy: DesktopPrisma;
  queries: string[];
} {
  const queries: string[] = [];
  const real = prisma.client.$queryRawUnsafe.bind(prisma.client);
  const spy = {
    client: {
      $queryRawUnsafe: (query: string, ...params: unknown[]) => {
        queries.push(query);
        return real(query, ...params);
      },
    },
  } as unknown as DesktopPrisma;
  return { spy, queries };
}

test("getAgentComponentDetailLocal skips the full-table plugin-usage aggregate for a non-plugin (FEA-3123)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "deep-research",
      invocations: 3,
    });

    const { spy, queries } = withQuerySpy(prisma);
    const detail = await getAgentComponentDetailLocal(
      spy,
      "skill::deep-research"
    );

    assert.ok(detail, "non-plugin detail should still resolve");
    assert.equal(detail.kind, "skill");
    assert.equal(detail.invocations, 3);
    assert.equal(detail.sessions, 1);

    assert.ok(
      queries.every((q) => !q.includes(PLUGIN_USAGE_SQL_SIGNATURE)),
      "PLUGIN_USAGE_SQL must not run for a non-plugin detail read"
    );
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal still issues the plugin-usage aggregate for a plugin (FEA-3123)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      invocations: 4,
    });

    const { spy, queries } = withQuerySpy(prisma);
    const detail = await getAgentComponentDetailLocal(spy, "plugin::gstack");

    assert.ok(detail, "plugin detail should resolve");
    assert.equal(detail.kind, "plugin");
    assert.equal(detail.invocations, 4);
    assert.ok(
      queries.some((q) => q.includes(PLUGIN_USAGE_SQL_SIGNATURE)),
      "PLUGIN_USAGE_SQL must still run for a plugin detail read"
    );
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal returns null for an unknown slug", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });
    const missing = await getAgentComponentDetailLocal(
      prisma,
      "skill::does-not-exist"
    );
    assert.equal(missing, null);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal returns null for a malformed slug", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    const bad = await getAgentComponentDetailLocal(prisma, "no-separator");
    assert.equal(bad, null);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal surfaces usage with no inventory row (unresolved source)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "local-only-skill",
      invocations: 3,
      harness: "claude",
      firstInvokedAt: "2026-06-01T00:00:00.000Z",
      lastInvokedAt: "2026-06-03T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "local-only-skill",
      invocations: 2,
      harness: "claude",
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });

    const result = await listAgentComponentsLocal(prisma, {});

    assert.equal(result.total, 1);
    const item = result.items[0];
    assert.equal(item.id, "skill::local-only-skill");
    assert.equal(item.name, "local-only-skill");
    assert.equal(item.kind, "skill");

    assert.equal(item.invocations, 5);
    assert.equal(item.sessions, 2);

    assert.equal(item.sourceType, "local");
    assert.equal(item.source, "local-only-skill");
    assert.equal(item.harness, "claude");

    assert.equal(item.firstSeenAt, "2026-06-01T00:00:00.000Z");
    assert.equal(item.lastSeenAt, "2026-06-03T00:00:00.000Z");

    assert.equal(item.lastInvokedAt, "2026-06-03T00:00:00.000Z");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal does not double-count usage that HAS an inventory row", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "deep-research",
      invocations: 4,
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "command",
      key: "orphan-cmd",
      invocations: 2,
    });

    const result = await listAgentComponentsLocal(prisma, {});

    assert.equal(result.total, 2);
    const bySlug = new Map(result.items.map((i) => [i.id, i]));
    const resolved = bySlug.get("skill::deep-research");
    assert.ok(resolved);
    assert.equal(resolved.invocations, 4);

    const unresolved = bySlug.get("command::orphan-cmd");
    assert.ok(unresolved);
    assert.equal(unresolved.invocations, 2);
    assert.equal(unresolved.sourceType, "local");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal surfaces usage whose only inventory row is tombstoned", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-skill",
      kind: "skill",
      externalId: "ext-skill",
      key: "removed-skill",
      uninstalledAt: "2026-06-05T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "removed-skill",
      invocations: 6,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    assert.equal(result.items[0].id, "skill::removed-skill");
    assert.equal(result.items[0].invocations, 6);
    assert.equal(result.items[0].sourceType, "local");
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal resolves detail for unresolved-source usage", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "local-only-skill",
      invocations: 3,
      lastInvokedAt: "2026-06-03T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "local-only-skill",
      invocations: 2,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::local-only-skill"
    );
    assert.ok(detail, "unresolved-source detail should resolve, not 404");
    assert.equal(detail.id, "skill::local-only-skill");
    assert.equal(detail.sourceType, "local");
    assert.equal(detail.invocations, 5);
    assert.equal(detail.sessions, 2);
    assert.equal(detail.prompt, null);
    assert.deepEqual(detail.provenance, []);

    assert.equal(detail.usageSessions.length, 2);
    assert.equal(detail.usageSessions[0].sessionId, "s1");
    assert.equal(detail.usageSessions[0].invocationCount, 3);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal collapses a mixed-harness unresolved identity to 'both'", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "mixed-skill",
      invocations: 2,
      harness: "claude",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "mixed-skill",
      invocations: 3,
      harness: "codex",
    });

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::mixed-skill"
    );
    assert.ok(detail, "unresolved-source detail should resolve, not 404");

    assert.equal(detail.harness, "both");
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal tags an unresolved mcp component sourceType 'server'", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "mcp",
      key: "orphan-mcp-server",
      invocations: 4,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 1);
    assert.equal(result.items[0].id, "mcp::orphan-mcp-server");
    assert.equal(result.items[0].kind, "mcp");
    assert.equal(result.items[0].sourceType, "server");
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal builds an unresolved mcp detail with server source and json format", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "mcp",
      key: "orphan-mcp-server",
      invocations: 4,
    });

    const detail = await getAgentComponentDetailLocal(
      prisma,
      "mcp::orphan-mcp-server"
    );
    assert.ok(detail, "unresolved mcp detail should resolve, not 404");
    assert.equal(detail.sourceType, "server");

    assert.equal(detail.properties.format, "json");
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal still 404s a slug with no inventory AND no usage", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "real-usage",
      invocations: 1,
    });

    const missing = await getAgentComponentDetailLocal(
      prisma,
      "skill::never-seen"
    );
    assert.equal(missing, null);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal does not double-count a non-ASCII key that resolves to inventory (FEA-3205)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-cafe",
      kind: "skill",
      externalId: "ext-cafe",
      key: "CAFÉ",
    });

    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "café",
      invocations: 4,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "café",
      invocations: 3,
    });

    const result = await listAgentComponentsLocal(prisma, {});

    assert.equal(
      result.total,
      1,
      "the non-ASCII identity surfaces exactly once"
    );
    assert.equal(result.items.length, 1);
    const item = result.items[0];
    assert.equal(item.id, "skill::café");

    assert.equal(item.invocations, 7);
    assert.equal(item.sessions, 2);

    const detail = await getAgentComponentDetailLocal(prisma, "skill::café");
    assert.ok(detail, "detail should resolve for the non-ASCII identity");
    assert.equal(detail.id, "skill::café");
    assert.equal(detail.invocations, 7);
    assert.equal(detail.sessions, 2);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal resolves a non-ASCII unresolved-source identity that appears in the list (FEA-3205)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "RÉSUMÉ",
      invocations: 5,
      lastInvokedAt: "2026-06-03T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "skill",
      key: "résumé",
      invocations: 2,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });

    const result = await listAgentComponentsLocal(prisma, {});

    assert.equal(
      result.total,
      1,
      "the non-ASCII identity surfaces exactly once"
    );
    const item = result.items[0];
    assert.equal(item.id, "skill::résumé");
    assert.equal(item.sourceType, "local");

    assert.equal(item.invocations, 7);
    assert.equal(item.sessions, 2);

    const detail = await getAgentComponentDetailLocal(prisma, "skill::résumé");
    assert.ok(detail, "unresolved non-ASCII detail should resolve, not 404");
    assert.equal(detail.id, "skill::résumé");
    assert.equal(detail.invocations, 7);
    assert.equal(detail.sessions, 2);
    assert.equal(detail.usageSessions.length, 2);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal computes LOC/$ = summed lines / summed cost across the component's deduped sessions", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-subagent",
      kind: "subagent",
      externalId: "ext-subagent",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "deep-research",
      invocations: 3,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "subagent",
      key: "deep-research",
      invocations: 2,
    });

    const source = fakeLocCostSource({
      s1: { loc: { added: 600, removed: 400 }, cost: 0.5 },
      s2: { loc: { added: 200, removed: 300 }, cost: 0.5 },
    });
    const result = await listAgentComponentsLocal(prisma, {}, null, source);
    const subagent = result.items.find(
      (i) => i.id === "subagent::deep-research"
    );
    assert.ok(subagent, "subagent row should be present");

    assert.ok(
      subagent.locPerDollar !== null &&
        Math.abs(subagent.locPerDollar - 1500) < 1e-9,
      `expected 1500, got ${subagent.locPerDollar}`
    );
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal dedups branch-fallback LOC per branch across sessions (FEA-3633)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-subagent",
      kind: "subagent",
      externalId: "ext-subagent",
      key: "deep-research",
    });

    for (const sessionId of ["s1", "s2", "s3"]) {
      await insertUsage(prisma, {
        sessionId,
        kind: "subagent",
        key: "deep-research",
        invocations: 1,
      });
    }
    const source = fakeLocCostSource({
      s1: {
        loc: { added: 600, removed: 400 },
        cost: 0.5,
        locSource: "branch_fallback",
        repositoryFullName: "org/repo",
        branch: "feat/shared",
      },
      s2: {
        loc: { added: 600, removed: 400 },
        cost: 0.5,
        locSource: "branch_fallback",
        repositoryFullName: "org/repo",
        branch: "feat/shared",
      },
      s3: {
        loc: { added: 600, removed: 400 },
        cost: 0.5,
        locSource: "branch_fallback",
        repositoryFullName: "org/repo",
        branch: "feat/shared",
      },
    });
    const result = await listAgentComponentsLocal(prisma, {}, null, source);
    const subagent = result.items.find(
      (i) => i.id === "subagent::deep-research"
    );
    assert.ok(subagent, "subagent row should be present");

    assert.ok(
      subagent.locPerDollar !== null &&
        Math.abs(subagent.locPerDollar - 1000 / 1.5) < 1e-9,
      `expected ${1000 / 1.5}, got ${subagent.locPerDollar}`
    );
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal reports LOC/$ = null when summed cost is 0 (no divide-by-zero)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-subagent",
      kind: "subagent",
      externalId: "ext-subagent",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "deep-research",
      invocations: 1,
    });
    const source = fakeLocCostSource({
      s1: { loc: { added: 100, removed: 0 }, cost: 0 },
    });
    const result = await listAgentComponentsLocal(prisma, {}, null, source);
    const subagent = result.items.find(
      (i) => i.id === "subagent::deep-research"
    );
    assert.ok(subagent);
    assert.equal(subagent.locPerDollar, null);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal reports LOC/$ = null when the sessions produced no measurable lines", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-subagent",
      kind: "subagent",
      externalId: "ext-subagent",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "deep-research",
      invocations: 1,
    });

    const source = fakeLocCostSource({ s1: { cost: 0.5 } });
    const result = await listAgentComponentsLocal(prisma, {}, null, source);
    const subagent = result.items.find(
      (i) => i.id === "subagent::deep-research"
    );
    assert.ok(subagent);
    assert.equal(subagent.locPerDollar, null);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal leaves LOC/$ null when no sessions source is wired", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-subagent",
      kind: "subagent",
      externalId: "ext-subagent",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "deep-research",
      invocations: 1,
    });
    const result = await listAgentComponentsLocal(prisma, {});
    const subagent = result.items.find(
      (i) => i.id === "subagent::deep-research"
    );
    assert.ok(subagent);
    assert.equal(subagent.locPerDollar, null);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal hides a plugin's LOC/$ (non-verifiable kind, FEA-4052)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "claude|/x|gstack",
      key: "gstack",
      name: "GStack",
      packId: "gstack",
    });
    await insertComponent(prisma, {
      id: "c-child-skill",
      kind: "skill",
      externalId: "gstack-skill",
      key: "gstack-nav",
      packId: "gstack",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "gstack-nav",
      invocations: 4,
    });

    const source = fakeLocCostSource({
      s1: { loc: { added: 2000, removed: 0 }, cost: 0.5 },
    });
    const result = await listAgentComponentsLocal(prisma, {}, null, source);
    const plugin = result.items.find((i) => i.id === "plugin::gstack");
    assert.ok(plugin, "plugin row should be present");

    assert.equal(plugin.invocations, 4);
    assert.equal(plugin.locPerDollar, null);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal hides a command's LOC/$ (non-verifiable kind, whitlockk PR #3720)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-command",
      kind: "command",
      externalId: "ext-command",
      key: "ship-it",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "command",
      key: "ship-it",
      invocations: 2,
    });

    const source = fakeLocCostSource({
      s1: { loc: { added: 1500, removed: 500 }, cost: 0.5 },
    });
    const result = await listAgentComponentsLocal(prisma, {}, null, source);
    const command = result.items.find((i) => i.id === "command::ship-it");
    assert.ok(command, "command row should be present");

    assert.equal(command.invocations, 2);
    assert.equal(command.locPerDollar, null);
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal computes LOC/$ from the invoking sessions", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-subagent",
      kind: "subagent",
      externalId: "ext-subagent",
      key: "deep-research",
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "subagent",
      key: "deep-research",
      invocations: 3,
      lastInvokedAt: "2026-06-02T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "subagent",
      key: "deep-research",
      invocations: 2,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });

    const source = fakeLocCostSource({
      s1: { loc: { added: 600, removed: 400 }, cost: 0.5 },
      s2: { loc: { added: 200, removed: 300 }, cost: 0.5 },
    });
    const detail = await getAgentComponentDetailLocal(
      prisma,
      "subagent::deep-research",
      null,
      source
    );
    assert.ok(detail, "detail should resolve");

    assert.ok(
      detail.locPerDollar !== null &&
        Math.abs(detail.locPerDollar - 1500) < 1e-9,
      `expected 1500, got ${detail.locPerDollar}`
    );

    assert.equal(detail.sessionsTab.length, 2);
  } finally {
    await close();
  }
});

test("coerceAgentComponentFilters parses startDate/endDate to canonical ISO", () => {
  const filters = coerceAgentComponentFilters({
    startDate: "2026-06-10T00:00:00.000Z",
    endDate: "2026-06-20",
  });
  assert.equal(filters.startDate, "2026-06-10T00:00:00.000Z");

  assert.equal(filters.endDate, "2026-06-20T00:00:00.000Z");
});

test("coerceAgentComponentFilters drops unparseable/non-string window bounds", () => {
  const filters = coerceAgentComponentFilters({
    startDate: "not-a-date",
    endDate: 1234,
  });
  assert.equal(filters.startDate, undefined);
  assert.equal(filters.endDate, undefined);
});

test("listAgentComponentsLocal windows usage by last_invoked_at >= startDate", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-windowed",
      kind: "skill",
      externalId: "skill:windowed",
      key: "windowed",
    });

    await insertUsage(prisma, {
      sessionId: "s-old",
      kind: "skill",
      key: "windowed",
      invocations: 2,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s-new",
      kind: "skill",
      key: "windowed",
      invocations: 3,
      lastInvokedAt: "2026-06-20T00:00:00.000Z",
    });

    const allTime = await listAgentComponentsLocal(prisma, {});
    const allTimeRow = allTime.items.find((i) => i.id === "skill::windowed");
    assert.equal(allTimeRow?.invocations, 5);
    assert.equal(allTimeRow?.sessions, 2);

    const windowed = await listAgentComponentsLocal(prisma, {
      startDate: "2026-06-10T00:00:00.000Z",
    });
    const windowedRow = windowed.items.find((i) => i.id === "skill::windowed");
    assert.equal(windowedRow?.invocations, 3);
    assert.equal(windowedRow?.sessions, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal bounds usage above by endDate", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-bounded",
      kind: "skill",
      externalId: "skill:bounded",
      key: "bounded",
    });
    await insertUsage(prisma, {
      sessionId: "s-in",
      kind: "skill",
      key: "bounded",
      invocations: 4,
      lastInvokedAt: "2026-06-05T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s-after",
      kind: "skill",
      key: "bounded",
      invocations: 9,
      lastInvokedAt: "2026-06-25T00:00:00.000Z",
    });

    const list = await listAgentComponentsLocal(prisma, {
      startDate: "2026-06-01T00:00:00.000Z",
      endDate: "2026-06-10T00:00:00.000Z",
    });
    const row = list.items.find((i) => i.id === "skill::bounded");
    assert.equal(row?.invocations, 4);
    assert.equal(row?.sessions, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal drops usage-tracked components with zero in-window usage", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-idle",
      kind: "skill",
      externalId: "skill:idle",
      key: "idle",
    });
    await insertComponent(prisma, {
      id: "c-active",
      kind: "skill",
      externalId: "skill:active",
      key: "active",
    });
    await insertUsage(prisma, {
      sessionId: "s-idle",
      kind: "skill",
      key: "idle",
      invocations: 5,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s-active",
      kind: "skill",
      key: "active",
      invocations: 5,
      lastInvokedAt: "2026-06-20T00:00:00.000Z",
    });

    const allTime = await listAgentComponentsLocal(prisma, {});
    assert.ok(allTime.items.some((i) => i.id === "skill::idle"));

    const windowed = await listAgentComponentsLocal(prisma, {
      startDate: "2026-06-10T00:00:00.000Z",
    });
    assert.ok(
      !windowed.items.some((i) => i.id === "skill::idle"),
      "a skill with no in-window usage is not part of the window"
    );
    assert.ok(windowed.items.some((i) => i.id === "skill::active"));

    assert.equal(windowed.total, 1);
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal keeps hook/config kinds under a window", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-hook",
      kind: "hook",
      externalId: "hook:pre-commit",
      key: "pre-commit",
    });
    await insertComponent(prisma, {
      id: "c-config",
      kind: "config",
      externalId: "config:settings",
      key: "settings",
    });

    const windowed = await listAgentComponentsLocal(prisma, {
      startDate: "2026-06-10T00:00:00.000Z",
    });
    assert.ok(windowed.items.some((i) => i.id === "hook::pre-commit"));
    assert.ok(windowed.items.some((i) => i.id === "config::settings"));
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal windows the plugin child-usage rollup", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-plugin",
      kind: "plugin",
      externalId: "plugin:pack-a",
      key: "pack-a",
      packId: "pack-a",
    });
    await insertComponent(prisma, {
      id: "c-child",
      kind: "skill",
      externalId: "skill:child",
      key: "child",
      packId: "pack-a",
    });
    await insertUsage(prisma, {
      sessionId: "s-old",
      kind: "skill",
      key: "child",
      invocations: 6,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });
    await insertUsage(prisma, {
      sessionId: "s-new",
      kind: "skill",
      key: "child",
      invocations: 4,
      lastInvokedAt: "2026-06-20T00:00:00.000Z",
    });

    const allTime = await listAgentComponentsLocal(prisma, {});
    assert.equal(
      allTime.items.find((i) => i.id === "plugin::pack-a")?.invocations,
      10
    );

    const windowed = await listAgentComponentsLocal(prisma, {
      startDate: "2026-06-10T00:00:00.000Z",
    });
    assert.equal(
      windowed.items.find((i) => i.id === "plugin::pack-a")?.invocations,
      4
    );
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal windows unresolved-source usage", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s-orphan-old",
      kind: "skill",
      key: "ghost",
      invocations: 3,
      lastInvokedAt: "2026-06-01T00:00:00.000Z",
    });

    const allTime = await listAgentComponentsLocal(prisma, {});
    assert.ok(allTime.items.some((i) => i.id === "skill::ghost"));

    const windowed = await listAgentComponentsLocal(prisma, {
      startDate: "2026-06-10T00:00:00.000Z",
    });
    assert.ok(!windowed.items.some((i) => i.id === "skill::ghost"));
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal excludes usage with no comparable last_invoked_at from any window", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-untimed",
      kind: "skill",
      externalId: "skill:untimed",
      key: "untimed",
    });

    await prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_component_session_usage
           (session_id, component_kind, component_key, invocations, error_count,
            harness, component_version_hash, first_invoked_at, last_invoked_at, started_day)
         VALUES ('s-untimed', 'skill', 'untimed', 7, 0, NULL, NULL, NULL, NULL, '2026-06-01')`
      )
    );

    const allTime = await listAgentComponentsLocal(prisma, {});
    assert.equal(
      allTime.items.find((i) => i.id === "skill::untimed")?.invocations,
      7
    );

    const upperBounded = await listAgentComponentsLocal(prisma, {
      endDate: "2026-06-30T00:00:00.000Z",
    });
    assert.ok(!upperBounded.items.some((i) => i.id === "skill::untimed"));

    const lowerBounded = await listAgentComponentsLocal(prisma, {
      startDate: "2026-01-01T00:00:00.000Z",
    });
    assert.ok(!lowerBounded.items.some((i) => i.id === "skill::untimed"));
  } finally {
    await close();
  }
});

test("matchingUsageRawKeys resolves mixed-case and padded raw keys for a normalized slug key (FEA-3264)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "tool",
      key: "Bash",
      invocations: 1,
    });
    await insertUsage(prisma, {
      sessionId: "s2",
      kind: "tool",
      key: "  bash  ",
      invocations: 1,
    });
    await insertUsage(prisma, {
      sessionId: "s3",
      kind: "tool",
      key: "bash",
      invocations: 1,
    });

    await insertUsage(prisma, {
      sessionId: "s4",
      kind: "tool",
      key: "Read",
      invocations: 1,
    });
    await insertUsage(prisma, {
      sessionId: "s5",
      kind: "skill",
      key: "Bash",
      invocations: 1,
    });

    const matched = await matchingUsageRawKeys(prisma, "tool", "bash");
    assert.deepEqual(matched.slice().sort(), ["  bash  ", "Bash", "bash"]);

    assert.deepEqual(await matchingUsageRawKeys(prisma, "tool", "nope"), []);
  } finally {
    await close();
  }
});

test("matchingUsageRawKeys folds a non-ASCII key that SQL lower() would miss (FEA-3205)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "CAFÉ",
      invocations: 1,
    });

    assert.deepEqual(await matchingUsageRawKeys(prisma, "skill", "café"), [
      "CAFÉ",
    ]);
  } finally {
    await close();
  }
});

test("rawKeyInClause binds trimmed keys and matches nothing when empty (FEA-3264)", () => {
  const single = rawKeyInClause(["Bash"]);
  assert.equal(single.clause, "trim(COALESCE(component_key, '')) IN (?)");
  assert.deepEqual(single.params, ["Bash"]);

  const qualified = rawKeyInClause(["  bash  ", "Bash"], "acsu.component_key");
  assert.equal(
    qualified.clause,
    "trim(COALESCE(acsu.component_key, '')) IN (?, ?)"
  );
  assert.deepEqual(qualified.params, ["bash", "Bash"]);

  const empty = rawKeyInClause([]);
  assert.equal(empty.clause, "1 = 0");
  assert.deepEqual(empty.params, []);
});

async function insertComponentWithResolvedState(
  prisma: DesktopPrisma,
  row: {
    id: string;
    kind: string;
    externalId: string;
    key: string;
    resolvedState: string;
    installPath?: string | null;
  }
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, name, harness,
          source, install_path, resolved_state,
          first_seen_at, last_seen_at, uninstalled_at)
       VALUES ($1, $2, $3, $4, $4, 'claude', NULL, $5, $6,
               '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', NULL)`,
      row.id,
      row.kind,
      row.externalId,
      row.key,
      row.installPath ?? "/home/u/.claude/skills/x.md",
      row.resolvedState
    )
  );
}

test("getAgentComponentDetailLocal surfaces the real resolved_state (not hardcoded unresolved) — FEA-3704", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponentWithResolvedState(prisma, {
      id: "c-resolved",
      kind: "skill",
      externalId: "ext-resolved",
      key: "resolved-skill",
      resolvedState: "resolved",
    });
    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::resolved-skill"
    );
    assert.ok(detail);
    assert.equal(detail.resolvedState, "resolved");
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal folds resolved_state across devices with cloud precedence (resolved wins) — FEA-3704", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponentWithResolvedState(prisma, {
      id: "c-dev-a",
      kind: "skill",
      externalId: "ext-a",
      key: "multi-device",
      resolvedState: "resolved",
    });
    await insertComponentWithResolvedState(prisma, {
      id: "c-dev-b",
      kind: "skill",
      externalId: "ext-b",
      key: "multi-device",
      resolvedState: "missing",
    });
    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::multi-device"
    );
    assert.ok(detail);
    assert.equal(detail.resolvedState, "resolved");
  } finally {
    await close();
  }
});

test("getAgentComponentDetailLocal defaults a row with no explicit resolved_state (legacy) to unresolved — FEA-3704", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-legacy",
      kind: "skill",
      externalId: "ext-legacy",
      key: "legacy-skill",
      installPath: "/home/u/.claude/skills/legacy.md",
    });
    const detail = await getAgentComponentDetailLocal(
      prisma,
      "skill::legacy-skill"
    );
    assert.ok(detail);
    assert.equal(detail.resolvedState, "unresolved");
  } finally {
    await close();
  }
});
