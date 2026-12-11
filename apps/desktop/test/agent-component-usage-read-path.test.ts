import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { test } from "vitest";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import {
  getAgentComponentDetailLocal,
  listAgentComponentsLocal,
} from "../src/main/dashboard/shared-agent-components-api.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { backfillSessionAnalytics } from "../src/main/database/session-analytics-maintenance.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import {
  type AgentComponentUsageCorpus,
  agentComponentUsageBatchItems,
  SEEDED_DATA_REVISION,
  seededInvocationLiterals,
} from "./e2e/helpers/seed-agent-component-usage-db.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const OBSERVED_AT = "2026-06-01T00:00:00.000Z";

const PRICED_SESSION_ID = "iss-5364-priced-session";
const UNPRICED_SESSION_ID = "iss-5364-unpriced-session";

const VALUE_COMPONENT_NAME = "acme/iss-5364-value";
const UNAVAILABLE_COMPONENT_NAME = "acme/iss-5364-unavailable";

const PRICED_COST_USD = 4;

const VALUE_INVOCATIONS = 12;
const UNAVAILABLE_INVOCATIONS = 3;

function corpus(): AgentComponentUsageCorpus {
  return {
    sessions: [
      {
        costUsd: PRICED_COST_USD,
        sessionId: PRICED_SESSION_ID,
      },
      {
        sessionId: UNPRICED_SESSION_ID,
      },
    ],
    components: [
      {
        id: "iss-5364-value",
        key: "iss-5364-value",
        name: VALUE_COMPONENT_NAME,
        usage: [
          { invocations: VALUE_INVOCATIONS, sessionId: PRICED_SESSION_ID },
        ],
      },
      {
        id: "iss-5364-unavailable",
        key: "iss-5364-unavailable",
        name: UNAVAILABLE_COMPONENT_NAME,
        usage: [
          {
            invocations: UNAVAILABLE_INVOCATIONS,
            sessionId: UNPRICED_SESSION_ID,
          },
        ],
      },
    ],
  };
}

async function applyCorpus(
  prisma: DesktopPrisma,
  seed: AgentComponentUsageCorpus
): Promise<void> {
  for (const item of agentComponentUsageBatchItems(seed, OBSERVED_AT)) {
    await prisma.write((client) =>
      client.$executeRawUnsafe(item.sql, ...item.args)
    );
  }
}

test("ISS-5364: the seeded usage corpus survives listAgentComponentsLocal", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await applyCorpus(prisma, corpus());

    const response = await listAgentComponentsLocal(
      prisma,
      {},
      null,
      createSqliteSessionSyncSource(prisma)
    );

    const value = response.items.find(
      (item) => item.name === VALUE_COMPONENT_NAME
    );
    const unavailable = response.items.find(
      (item) => item.name === UNAVAILABLE_COMPONENT_NAME
    );
    assert.ok(value, "the value row must survive the inventory read");
    assert.ok(unavailable, "the unavailable row must survive the read");

    assert.equal(value.invocations, VALUE_INVOCATIONS);
    assert.equal(value.sessions, 1);
    assert.equal(unavailable.invocations, UNAVAILABLE_INVOCATIONS);
    assert.equal(unavailable.sessions, 1);
    assert.equal(value.kind, AgentComponentKind.Subagent);

    assert.equal(value.locPerDollar, null);
    assert.equal(unavailable.locPerDollar, null);
  } finally {
    await close();
  }
});

test("the E2E seeder's pinned data revision tracks effectiveDataRevision()", () => {
  assert.equal(
    SEEDED_DATA_REVISION,
    effectiveDataRevision(),
    `seed-agent-component-usage-db.ts pins SEEDED_DATA_REVISION=${SEEDED_DATA_REVISION}, but effectiveDataRevision() is now ${effectiveDataRevision()}. Update the pin, or the seeded E2E sessions go stale and boot maintenance wipes their agent_component_session_usage rows.`
  );
});

test("ISS-5464: the seeded corpus survives boot maintenance", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await applyCorpus(prisma, corpus());

    const read = async () =>
      await getAgentComponentDetailLocal(
        prisma,
        `${AgentComponentKind.Subagent}::iss-5364-value`,
        null,
        createSqliteSessionSyncSource(prisma)
      );

    const before = await read();
    assert.equal(
      before?.sessionsTab.length,
      1,
      "the seeded session must be on the detail Sessions tab before boot"
    );

    await backfillSessionAnalytics(prisma, () => undefined);

    const after = await read();
    assert.equal(
      after?.sessionsTab.length,
      1,
      "boot maintenance must not empty the seeded Sessions tab — seed agent_component_invocations, never weaken the assertion"
    );
    assert.equal(
      after?.sessions,
      1,
      "the detail Sessions count must survive boot maintenance"
    );
    assert.equal(
      after?.invocations,
      VALUE_INVOCATIONS,
      "the rebuilt rollup must reproduce the seeded invocation count exactly"
    );

    const identities = await prisma.client.$queryRawUnsafe<
      { component_kind: string; component_key: string }[]
    >(
      "SELECT DISTINCT component_kind, component_key FROM agent_component_session_usage ORDER BY component_key"
    );
    assert.deepEqual(
      identities.map((row) => `${row.component_kind}::${row.component_key}`),
      ["subagent::iss-5364-unavailable", "subagent::iss-5364-value"],
      "boot maintenance must not re-key the rollup onto a phantom tool identity"
    );
  } finally {
    await close();
  }
});

test("ISS-5464: the seeder's pinned invocation literals track @repo/api", () => {
  assert.deepEqual(
    seededInvocationLiterals(),
    {
      anchorKind: AgentComponentInvocationAnchorKind.Timestamp,
      attributionStatus: AgentComponentInvocationAttributionStatus.Unresolved,
      evidenceClass: AgentComponentInvocationEvidenceClass.None,
      relationship: AgentComponentInvocationRelationship.Direct,
    },
    "seed-agent-component-usage-db.ts pins the agent_component_invocations enum members as literals; update them to match @repo/api"
  );
});
