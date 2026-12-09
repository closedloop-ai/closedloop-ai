import assert from "node:assert/strict";
import { afterAll, test } from "vitest";
import { queryIsSkillLoaded } from "../src/main/dashboard/optimization-analytics-queries.js";
import {
  getAgentComponentDetailLocal,
  listAgentComponentsLocal,
} from "../src/main/dashboard/shared-agent-components-api.js";
import { createSqliteDashboardQueries } from "../src/main/database/dashboard-queries.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  insertComponent as seedComponent,
  insertUsage as seedUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const EARLIER_WHOLE_SECOND = "2026-06-22T10:00:00Z";
const LATER_SUBSECOND = "2026-06-22T10:00:00.500Z";
const OFFSET_FORM_EARLIEST = "2026-06-22T09:00:00+05:30";
const UNPARSEABLE_OFFSET = "2026-06-22T21:00:00.000+0530";
const OFFSET_FORM_LATER = "2026-06-22T23:00:00+05:00";
const IMPOSSIBLE_INSTANT = "2026-06-22T19:60:00.000Z";
const CANONICAL_WHOLE_SECOND = "2026-06-22T10:00:00.000Z";

const openStores: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const close of openStores) {
    await close();
  }
});

async function openStore(): Promise<DesktopPrisma> {
  const { prisma, close } = await openTestPrisma();
  openStores.push(close);
  return prisma;
}

async function insertSession(
  prisma: DesktopPrisma,
  id: string,
  startedAt: string | null,
  cwd: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness, cwd)
       VALUES ($1, $1, 'inactive', $2, $3, 'claude', $4)`,
      id,
      startedAt,
      startedAt ?? LATER_SUBSECOND,
      cwd
    )
  );
}

async function insertToolEvent(
  prisma: DesktopPrisma,
  id: string,
  toolName: string,
  createdAt: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
       VALUES ($1, 's-tools', 'PreToolUse', $2, $3)`,
      id,
      toolName,
      createdAt
    )
  );
}

async function insertUsage(
  prisma: DesktopPrisma,
  sessionId: string,
  componentKey: string,
  lastInvokedAt: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_session_usage
         (session_id, component_kind, component_key, invocations, error_count,
          started_day, last_invoked_at)
       VALUES ($1, 'skill', $2, 1, 0, '2026-06-22', $3)`,
      sessionId,
      componentKey,
      lastInvokedAt
    )
  );
}

test("ISS-6815 getTools reports the latest INSTANT, not the largest byte string", async () => {
  const prisma = await openStore();
  await insertSession(prisma, "s-tools", LATER_SUBSECOND, "/repo/tools");
  await insertToolEvent(prisma, "e1", "Bash", EARLIER_WHOLE_SECOND);
  await insertToolEvent(prisma, "e2", "Bash", LATER_SUBSECOND);
  await insertToolEvent(prisma, "e3", "Bash", OFFSET_FORM_EARLIEST);
  await insertToolEvent(prisma, "e4", "Grep", UNPARSEABLE_OFFSET);
  await insertToolEvent(prisma, "e5", "Grep", LATER_SUBSECOND);

  const tools = await createSqliteDashboardQueries(prisma).getTools();
  const byName = new Map(tools.map((tool) => [tool.toolName, tool]));

  assert.equal(byName.get("Bash")?.lastUsedAt, LATER_SUBSECOND);
  assert.equal(byName.get("Bash")?.invocationCount, 3);
  assert.equal(byName.get("Bash")?.sessionCount, 1);
  assert.equal(byName.get("Grep")?.lastUsedAt, UNPARSEABLE_OFFSET);
});

test("ISS-6815 an impossible instant is not canonical, so it cannot beat a real one", async () => {
  const prisma = await openStore();
  await insertSession(prisma, "s-tools", LATER_SUBSECOND, "/repo/tools");
  await insertToolEvent(prisma, "e1", "Read", IMPOSSIBLE_INSTANT);
  await insertToolEvent(prisma, "e2", "Read", OFFSET_FORM_LATER);

  const tools = await createSqliteDashboardQueries(prisma).getTools();
  const read = tools.find((tool) => tool.toolName === "Read");

  assert.equal(read?.lastUsedAt, OFFSET_FORM_LATER);
  assert.equal(read?.invocationCount, 2);
});

test("ISS-6815 isSkillLoaded reports the latest INSTANT last used", async () => {
  const prisma = await openStore();
  await insertSession(prisma, "s-a", LATER_SUBSECOND, "/repo/skills");
  await insertSession(prisma, "s-b", LATER_SUBSECOND, "/repo/skills");
  await insertSession(prisma, "s-c", LATER_SUBSECOND, "/repo/skills");
  await insertUsage(prisma, "s-a", "lint", EARLIER_WHOLE_SECOND);
  await insertUsage(prisma, "s-b", "lint", LATER_SUBSECOND);
  await insertUsage(prisma, "s-c", "lint", OFFSET_FORM_EARLIEST);

  const loaded = await queryIsSkillLoaded(prisma, "lint");

  assert.equal(loaded.lastUsedAt, LATER_SUBSECOND);
  assert.equal(loaded.totalInvocations, 3);
});

test("ISS-6815 isSkillLoaded falls back to raw when one usage row cannot be read", async () => {
  const prisma = await openStore();
  await insertSession(prisma, "s-d", LATER_SUBSECOND, "/repo/skills");
  await insertSession(prisma, "s-e", LATER_SUBSECOND, "/repo/skills");
  await insertUsage(prisma, "s-d", "fmt", LATER_SUBSECOND);
  await insertUsage(prisma, "s-e", "fmt", UNPARSEABLE_OFFSET);

  const loaded = await queryIsSkillLoaded(prisma, "fmt");

  assert.equal(loaded.lastUsedAt, UNPARSEABLE_OFFSET);
  assert.equal(loaded.totalInvocations, 2);
});

test("ISS-7663 the list's usage recency is the latest INSTANT, not the largest bytes", async () => {
  const prisma = await openStore();
  await seedComponent(prisma, {
    externalId: "ext-lint",
    id: "c-lint",
    key: "lint",
    kind: "skill",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "lint",
    kind: "skill",
    lastInvokedAt: EARLIER_WHOLE_SECOND,
    sessionId: "s-a",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "lint",
    kind: "skill",
    lastInvokedAt: LATER_SUBSECOND,
    sessionId: "s-b",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "lint",
    kind: "skill",
    lastInvokedAt: OFFSET_FORM_EARLIEST,
    sessionId: "s-c",
  });

  const [item] = (await listAgentComponentsLocal(prisma, {})).items;

  assert.equal(item?.lastInvokedAt, LATER_SUBSECOND);
  assert.equal(item?.invocations, 3);
  assert.equal(item?.sessions, 3);
});

test("ISS-7663 an unresolved identity bounds first/last seen by INSTANT, both ends", async () => {
  const prisma = await openStore();
  await seedUsage(prisma, {
    firstInvokedAt: LATER_SUBSECOND,
    invocations: 1,
    key: "orphan",
    kind: "skill",
    lastInvokedAt: LATER_SUBSECOND,
    sessionId: "s-a",
  });
  await seedUsage(prisma, {
    firstInvokedAt: EARLIER_WHOLE_SECOND,
    invocations: 1,
    key: "orphan",
    kind: "skill",
    lastInvokedAt: EARLIER_WHOLE_SECOND,
    sessionId: "s-b",
  });

  const [item] = (await listAgentComponentsLocal(prisma, {})).items;

  assert.equal(item?.firstSeenAt, CANONICAL_WHOLE_SECOND);
  assert.equal(item?.lastSeenAt, LATER_SUBSECOND);
});

test("ISS-7663 one unreadable usage stamp drops the identity back to raw", async () => {
  const prisma = await openStore();
  await seedComponent(prisma, {
    externalId: "ext-fmt",
    id: "c-fmt",
    key: "fmt",
    kind: "skill",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "fmt",
    kind: "skill",
    lastInvokedAt: LATER_SUBSECOND,
    sessionId: "s-a",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "fmt",
    kind: "skill",
    lastInvokedAt: UNPARSEABLE_OFFSET,
    sessionId: "s-b",
  });

  const [item] = (await listAgentComponentsLocal(prisma, {})).items;

  assert.equal(item?.lastInvokedAt, UNPARSEABLE_OFFSET);
  assert.equal(item?.invocations, 2);
});

test("ISS-7663 an unresolved detail orders sessions and bounds them by INSTANT", async () => {
  const prisma = await openStore();
  await seedUsage(prisma, {
    firstInvokedAt: EARLIER_WHOLE_SECOND,
    invocations: 1,
    key: "orphan",
    kind: "skill",
    lastInvokedAt: EARLIER_WHOLE_SECOND,
    sessionId: "s-earlier",
  });
  await seedUsage(prisma, {
    firstInvokedAt: LATER_SUBSECOND,
    invocations: 1,
    key: "orphan",
    kind: "skill",
    lastInvokedAt: LATER_SUBSECOND,
    sessionId: "s-later",
  });

  const detail = await getAgentComponentDetailLocal(prisma, "skill::orphan");

  assert.deepEqual(
    detail?.usageSessions?.map((session) => session.sessionId),
    ["s-later", "s-earlier"]
  );
  assert.equal(detail?.firstSeenAt, CANONICAL_WHOLE_SECOND);
  assert.equal(detail?.lastSeenAt, LATER_SUBSECOND);
});

test("ISS-7663 a resolved detail reports and orders by the latest usage INSTANT", async () => {
  const prisma = await openStore();
  await seedComponent(prisma, {
    externalId: "ext-lint",
    id: "c-lint",
    key: "lint",
    kind: "skill",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "lint",
    kind: "skill",
    lastInvokedAt: EARLIER_WHOLE_SECOND,
    sessionId: "s-earlier",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "lint",
    kind: "skill",
    lastInvokedAt: LATER_SUBSECOND,
    sessionId: "s-later",
  });

  const detail = await getAgentComponentDetailLocal(prisma, "skill::lint");

  assert.equal(detail?.lastInvokedAt, LATER_SUBSECOND);
  assert.deepEqual(
    detail?.usageSessions?.map((session) => session.sessionId),
    ["s-later", "s-earlier"]
  );
});

test("ISS-7663 a plugin rolls up its children by INSTANT and orders sessions by it", async () => {
  const prisma = await openStore();
  await seedComponent(prisma, {
    externalId: "claude|/x|pack",
    id: "c-plugin",
    key: "pack",
    kind: "plugin",
    packId: "pack",
  });
  await seedComponent(prisma, {
    externalId: "pack-skill",
    id: "c-child",
    key: "pack-nav",
    kind: "skill",
    packId: "pack",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "pack-nav",
    kind: "skill",
    lastInvokedAt: EARLIER_WHOLE_SECOND,
    sessionId: "s-earlier",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "pack-nav",
    kind: "skill",
    lastInvokedAt: LATER_SUBSECOND,
    sessionId: "s-later",
  });

  const items = (await listAgentComponentsLocal(prisma, {})).items;
  const plugin = items.find((item) => item.kind === "plugin");
  assert.equal(plugin?.lastInvokedAt, LATER_SUBSECOND);

  const detail = await getAgentComponentDetailLocal(prisma, "plugin::pack");
  assert.deepEqual(
    detail?.usageSessions?.map((session) => session.sessionId),
    ["s-later", "s-earlier"]
  );
});

test("ISS-7663 one unreadable stamp drops the WHOLE session ranking to raw", async () => {
  const prisma = await openStore();
  await seedUsage(prisma, {
    invocations: 1,
    key: "orphan",
    kind: "skill",
    lastInvokedAt: OFFSET_FORM_LATER,
    sessionId: "s-canon",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "orphan",
    kind: "skill",
    lastInvokedAt: UNPARSEABLE_OFFSET,
    sessionId: "s-raw",
  });

  const detail = await getAgentComponentDetailLocal(prisma, "skill::orphan");

  assert.deepEqual(
    detail?.usageSessions?.map((session) => session.sessionId),
    ["s-canon", "s-raw"]
  );
});

test("ISS-7663 one unreadable stamp drops the resolved and plugin session rankings to raw", async () => {
  const prisma = await openStore();
  await seedComponent(prisma, {
    externalId: "ext-lint",
    id: "c-lint",
    key: "lint",
    kind: "skill",
  });
  await seedComponent(prisma, {
    externalId: "claude|/x|pack",
    id: "c-plugin",
    key: "pack",
    kind: "plugin",
    packId: "pack",
  });
  await seedComponent(prisma, {
    externalId: "pack-skill",
    id: "c-child",
    key: "pack-nav",
    kind: "skill",
    packId: "pack",
  });
  for (const key of ["lint", "pack-nav"]) {
    await seedUsage(prisma, {
      invocations: 1,
      key,
      kind: "skill",
      lastInvokedAt: OFFSET_FORM_LATER,
      sessionId: "s-canon",
    });
    await seedUsage(prisma, {
      invocations: 1,
      key,
      kind: "skill",
      lastInvokedAt: UNPARSEABLE_OFFSET,
      sessionId: "s-raw",
    });
  }

  const resolved = await getAgentComponentDetailLocal(prisma, "skill::lint");
  assert.deepEqual(
    resolved?.usageSessions?.map((session) => session.sessionId),
    ["s-canon", "s-raw"]
  );

  const plugin = await getAgentComponentDetailLocal(prisma, "plugin::pack");
  assert.deepEqual(
    plugin?.usageSessions?.map((session) => session.sessionId),
    ["s-canon", "s-raw"]
  );
});

const WINDOW_START = "2026-06-22T10:00:00.000Z";
const IN_WINDOW_OFFSET_FORM = "2026-06-22T07:00:00-05:00";
const OUT_OF_WINDOW_OFFSET_FORM = "2026-06-22T14:00:00+05:30";

test("ISS-7663 a usage window admits and rejects by INSTANT, not by bytes", async () => {
  const prisma = await openStore();
  for (const key of ["inside", "outside"]) {
    await seedComponent(prisma, {
      externalId: `ext-${key}`,
      id: `c-${key}`,
      key,
      kind: "skill",
    });
  }
  await seedUsage(prisma, {
    invocations: 1,
    key: "inside",
    kind: "skill",
    lastInvokedAt: IN_WINDOW_OFFSET_FORM,
    sessionId: "s-in",
  });
  await seedUsage(prisma, {
    invocations: 1,
    key: "outside",
    kind: "skill",
    lastInvokedAt: OUT_OF_WINDOW_OFFSET_FORM,
    sessionId: "s-out",
  });

  const { items } = await listAgentComponentsLocal(prisma, {
    startDate: WINDOW_START,
  });

  assert.deepEqual(
    items.map((item) => item.slug),
    ["skill::inside"]
  );
  assert.equal(items[0]?.invocations, 1);
  assert.equal(items[0]?.sessions, 1);
});

test("ISS-7663 a usage row with no invocation instant belongs to no window", async () => {
  const prisma = await openStore();
  await seedComponent(prisma, {
    externalId: "ext-untimed",
    id: "c-untimed",
    key: "untimed",
    kind: "skill",
  });
  await seedUsage(prisma, {
    firstInvokedAt: null,
    invocations: 1,
    key: "untimed",
    kind: "skill",
    lastInvokedAt: null,
    sessionId: "s-untimed",
  });

  const allTime = await listAgentComponentsLocal(prisma, {});
  assert.equal(allTime.items[0]?.slug, "skill::untimed");
  assert.equal(allTime.items[0]?.invocations, 1);

  assert.deepEqual(
    (await listAgentComponentsLocal(prisma, { startDate: WINDOW_START })).items,
    []
  );
  assert.deepEqual(
    (await listAgentComponentsLocal(prisma, { endDate: WINDOW_START })).items,
    []
  );
});
