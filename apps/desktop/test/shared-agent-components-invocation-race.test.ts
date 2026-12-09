import assert from "node:assert/strict";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { test } from "vitest";
import { getAgentComponentDetailLocal } from "../src/main/dashboard/shared-agent-components-api.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  insertInvocations,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const INVOCATION_COUNT_SQL_SIGNATURE = "AS unmatched_count";

function withZeroedInvocationCount(prisma: DesktopPrisma): DesktopPrisma {
  const real = prisma.client.$queryRawUnsafe.bind(prisma.client);
  return {
    client: {
      $queryRawUnsafe: (query: string, ...params: unknown[]) =>
        query.includes(INVOCATION_COUNT_SQL_SIGNATURE)
          ? Promise.resolve([
              { total: 0, unmatched_count: 0, ambiguous_count: 0 },
            ])
          : real(query, ...params),
    },
  } as unknown as DesktopPrisma;
}

test("getAgentComponentDetailLocal keeps a delivered invocation page when the count races to zero", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s-racy-count",
      kind: AgentComponentInvocationKind.Skill,
      key: "ghost",
      invocations: 1,
    });
    await insertInvocations(prisma, [
      {
        id: "inv-racy",
        sessionId: "s-racy-count",
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: "ghost",
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: "s-racy-count",
        status: AgentComponentInvocationAttributionStatus.Unresolved,
      },
    ]);

    const consistent = await getAgentComponentDetailLocal(
      prisma,
      "skill::ghost"
    );
    assert.equal(consistent?.invocationRows?.items.length, 1);

    const detail = await getAgentComponentDetailLocal(
      withZeroedInvocationCount(prisma),
      "skill::ghost"
    );

    assert.ok(
      detail?.invocationRows,
      "delivered rows must outlive a count that contradicts them"
    );
    assert.equal(detail.invocationRows.items.length, 1);
    assert.equal(detail.invocationRows.items[0].id, "inv-racy");
    assert.equal(detail.invocationRows.total, 0);
  } finally {
    await close();
  }
});
