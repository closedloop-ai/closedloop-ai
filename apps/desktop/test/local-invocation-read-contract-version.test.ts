import assert from "node:assert/strict";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { test } from "vitest";
import { readAgentComponentInvocationPage } from "../src/main/dashboard/local-invocation-read.js";
import { insertInvocations } from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const COMPONENT_KEY = "contract-version-check";
const SESSION_ID = "session-contract-version";

const STORED_VERSION_CELLS = [
  ["inv-valid", "3", 3],
  ["inv-corrupt", "'n/a'", "absent"],
  ["inv-blank", "''", "absent"],
  ["inv-whitespace", "'   '", "absent"],
  ["inv-zero", "0", "absent"],
  ["inv-negative", "-1", "absent"],
  ["inv-null", "NULL", "absent"],
] as const;

test("ISS-7580: an unreadable normalizer contract version is omitted, never 0", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertInvocations(
      prisma,
      STORED_VERSION_CELLS.map(([id], sequence) => ({
        id,
        sessionId: SESSION_ID,
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: COMPONENT_KEY,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: SESSION_ID,
        sequence,
      }))
    );
    await prisma.write(async (client) => {
      for (const [id, cell] of STORED_VERSION_CELLS) {
        await client.$executeRawUnsafe(
          `UPDATE agent_component_invocations SET normalizer_contract_version = ${cell} WHERE id = '${id}'`
        );
      }
    });

    const page = await readAgentComponentInvocationPage(
      prisma,
      AgentComponentInvocationKind.Skill,
      COMPONENT_KEY,
      []
    );
    const versionsById = Object.fromEntries(
      (page?.items ?? []).map((item) => [
        item.id,
        "normalizerContractVersion" in item
          ? item.normalizerContractVersion
          : "absent",
      ])
    );
    assert.deepEqual(
      versionsById,
      Object.fromEntries(
        STORED_VERSION_CELLS.map(([id, , expected]) => [id, expected])
      )
    );
  } finally {
    await close();
  }
});
