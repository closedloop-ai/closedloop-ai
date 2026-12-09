import assert from "node:assert/strict";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { test } from "vitest";
import { readAgentComponentInvocationPage } from "../src/main/dashboard/local-invocation-read.js";
import type { CapturedStatement } from "../src/main/database/prisma-statement-observers.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import {
  insertComponent,
  insertInvocations,
} from "./agent-components-test-fixtures.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

type QueryPlanRow = { detail: string };
type SqliteMasterRow = { sql: string | null };
type RootPageRow = { name: string; rootpage: unknown };
type BytecodeRow = { opcode: string; p1: unknown; p2: unknown };

const SESSION_ID = "session-unlinked-key-probe";
const LINKED_COMPONENT_ID = "cmp-bash";
const STORED_KEY = "Bash";
const NORMALIZED_KEY = "bash";

const INVOCATIONS_TABLE = "agent_component_invocations";
const UNLINKED_INDEX_NAME = "idx_aci_unlinked_kind_key";
const RESIDUAL_INDEX_NAME = "idx_aci_kind_key_invoked_at";

const UNLINKED_SEEK_RE = new RegExp(
  `SEARCH agent_component_invocations USING (?:COVERING )?INDEX ${UNLINKED_INDEX_NAME} \\(component_kind=\\?\\)`
);
const INVOCATIONS_SCAN_RE = /\bSCAN agent_component_invocations\b/;
const PARTIAL_PREDICATE_RE =
  /\bWHERE\s+"?local_component_id"?\s+IS\s+NULL\s*;?\s*$/i;
const KEY_COLUMNS_RE = /\(\s*"?component_kind"?\s*,\s*"?component_key"?\s*\)/i;
const PROBE_RE = /SELECT\s+DISTINCT\s+component_key/i;

async function explain(
  h: OpenTestPrisma,
  statement: CapturedStatement
): Promise<string> {
  const rows = await h.prisma.read((reader) =>
    reader.$queryRawUnsafe<QueryPlanRow[]>(
      `EXPLAIN QUERY PLAN ${statement.sql}`,
      ...statement.args
    )
  );
  return rows.map((row) => row.detail).join(" | ");
}

async function tableReadOpcodes(
  h: OpenTestPrisma,
  statement: CapturedStatement
): Promise<string[]> {
  const roots = await h.prisma.read((reader) =>
    reader.$queryRawUnsafe<RootPageRow[]>(
      "SELECT name, rootpage FROM sqlite_master WHERE name IN ($1, $2)",
      INVOCATIONS_TABLE,
      UNLINKED_INDEX_NAME
    )
  );
  const rootPage = (name: string): number =>
    Number(roots.find((row) => row.name === name)?.rootpage);
  const tableRoot = rootPage(INVOCATIONS_TABLE);
  const indexRoot = rootPage(UNLINKED_INDEX_NAME);
  if (!(Number.isInteger(tableRoot) && Number.isInteger(indexRoot))) {
    throw new Error(
      `could not resolve the root pages of ${INVOCATIONS_TABLE} / ${UNLINKED_INDEX_NAME}`
    );
  }

  const rows = await h.prisma.read((reader) =>
    reader.$queryRawUnsafe<BytecodeRow[]>(
      `EXPLAIN ${statement.sql}`,
      ...statement.args
    )
  );
  const cursorsOn = (root: number): Set<number> =>
    new Set(
      rows
        .filter((row) => row.opcode === "OpenRead" && Number(row.p2) === root)
        .map((row) => Number(row.p1))
    );
  if (cursorsOn(indexRoot).size === 0) {
    throw new Error(
      `${UNLINKED_INDEX_NAME} is never opened by the probe — the cursor mapping this assertion depends on no longer describes the plan`
    );
  }

  const tableCursors = cursorsOn(tableRoot);
  return rows
    .filter(
      (row) => row.opcode === "Column" && tableCursors.has(Number(row.p1))
    )
    .map(
      (row) => `${row.opcode} cursor ${Number(row.p1)} column ${Number(row.p2)}`
    );
}

async function readIndexDdl(
  h: OpenTestPrisma,
  name: string
): Promise<string | undefined> {
  const [row] = await h.prisma.read((reader) =>
    reader.$queryRawUnsafe<SqliteMasterRow[]>(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = $1",
      name
    )
  );
  return row?.sql ?? undefined;
}

test("ISS-6843: the component-detail probe seeks the unlinked-key index instead of scanning the kind partition", async () => {
  const captured: CapturedStatement[] = [];
  const h = await openTestPrisma(createWriteQueue(), {
    onStatement: (statement) => captured.push(statement),
  });
  try {
    const ddl = await readIndexDdl(h, UNLINKED_INDEX_NAME);
    assert.ok(
      ddl,
      `${UNLINKED_INDEX_NAME} is missing from the migrated schema`
    );
    assert.match(
      ddl,
      PARTIAL_PREDICATE_RE,
      `${UNLINKED_INDEX_NAME} must be partial on the predicate the probe implies, got: ${ddl}`
    );
    assert.match(
      ddl,
      KEY_COLUMNS_RE,
      `${UNLINKED_INDEX_NAME} must be keyed on (component_kind, component_key) and nothing else — a wider key costs writes the probe never reads, got: ${ddl}`
    );

    await insertComponent(h.prisma, {
      id: LINKED_COMPONENT_ID,
      kind: AgentComponentInvocationKind.Tool,
      externalId: NORMALIZED_KEY,
      key: NORMALIZED_KEY,
    });
    await insertInvocations(h.prisma, [
      {
        id: "inv-linked",
        sessionId: SESSION_ID,
        componentKind: AgentComponentInvocationKind.Tool,
        componentKey: NORMALIZED_KEY,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: SESSION_ID,
        sequence: 0,
        localComponentId: LINKED_COMPONENT_ID,
      },
      {
        id: "inv-unlinked",
        sessionId: SESSION_ID,
        componentKind: AgentComponentInvocationKind.Tool,
        componentKey: STORED_KEY,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: SESSION_ID,
        sequence: 1,
      },
      {
        id: "inv-other-kind",
        sessionId: SESSION_ID,
        componentKind: AgentComponentInvocationKind.Skill,
        componentKey: STORED_KEY,
        anchorKind: AgentComponentInvocationAnchorKind.Session,
        anchorValue: SESSION_ID,
        sequence: 2,
      },
    ]);

    captured.length = 0;
    const page = await readAgentComponentInvocationPage(
      h.prisma,
      AgentComponentInvocationKind.Tool,
      NORMALIZED_KEY,
      []
    );
    assert.deepEqual(
      (page?.items ?? []).map((item) => item.id),
      ["inv-unlinked"],
      "the fallback arm must resolve exactly the unlinked row whose normalized key matches"
    );

    const probes = captured.filter((statement) => PROBE_RE.test(statement.sql));
    assert.equal(
      probes.length,
      1,
      `the read must issue ONE unresolved-key probe per detail load for this plan to cover it, got: ${JSON.stringify(probes.map((statement) => statement.sql))}`
    );
    const [probe] = probes;

    const plan = await explain(h, probe);
    assert.match(
      plan,
      UNLINKED_SEEK_RE,
      `the probe must seek ${UNLINKED_INDEX_NAME} on the kind, got: ${plan}`
    );
    assert.doesNotMatch(
      plan,
      INVOCATIONS_SCAN_RE,
      `the probe must not walk agent_component_invocations — that is the per-load cost this index removes, got: ${plan}`
    );
    assert.doesNotMatch(
      plan,
      new RegExp(RESIDUAL_INDEX_NAME),
      `the probe must not fall back to ${RESIDUAL_INDEX_NAME}, whose entries carry no local_component_id and so cost a table lookup each, got: ${plan}`
    );

    assert.deepEqual(
      await tableReadOpcodes(h, probe),
      [],
      `the probe must answer from ${UNLINKED_INDEX_NAME} alone — any read off the ${INVOCATIONS_TABLE} cursor is the per-row lookup this index removes, and means rows the partial predicate should have excluded are back in it`
    );
  } finally {
    await h.close();
  }
});
