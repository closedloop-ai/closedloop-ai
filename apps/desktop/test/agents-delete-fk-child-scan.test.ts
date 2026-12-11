import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";

type ExplainRow = {
  addr: number | bigint;
  opcode: string;
  p1: number | bigint;
};

const SCAN_OPCODES = new Set(["Rewind", "Last"]);
const CURSOR_OPEN_OPCODES = new Set(["OpenRead", "OpenWrite"]);

let dir: string;
let db: SqliteAgentDatabase;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "agents-delete-fk-scan-"));
  db = await openTestDb(dir);
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

function fullScans(rows: ExplainRow[]): number {
  let scans = 0;
  let cursors = new Set<number>();
  for (const row of rows) {
    if (Number(row.addr) === 0) {
      cursors = new Set();
    }
    const cursor = Number(row.p1);
    if (CURSOR_OPEN_OPCODES.has(row.opcode)) {
      cursors.add(cursor);
    } else if (SCAN_OPCODES.has(row.opcode) && cursors.has(cursor)) {
      scans += 1;
    }
  }
  return scans;
}

describe("deleting an agents row (ISS-11388)", () => {
  it("looks its foreign-key children up by index instead of scanning them", async () => {
    const rows = await db.prisma.client.$queryRawUnsafe<ExplainRow[]>(
      "EXPLAIN DELETE FROM agents WHERE id = $1",
      "agent-probe"
    );

    expect(rows.some((row) => row.opcode === "FkCounter")).toBe(true);
    expect(fullScans(rows)).toBe(0);
  });
});
