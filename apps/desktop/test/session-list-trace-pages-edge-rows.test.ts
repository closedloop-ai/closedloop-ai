import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { SqliteEventRow } from "../src/main/database/db-row-types.js";
import {
  eventPages,
  timelineEventPages,
} from "../src/main/database/session-list-trace-pages.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { insertSqliteSession } from "./sqlite-session-fixtures.js";

type TestDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const SESSION_ID = "pages-session";
const NULL_ROW_COUNT = 600;
const T1 = "2026-09-21T11:00:00.000Z";
const T2 = "2026-09-21T11:05:00.000Z";

describe("eventPages", () => {
  it("continues past a page that ends on a NULL created_at to the dated rows", async () => {
    await withDatabase("null-created", async (db) => {
      const nullIds = Array.from(
        { length: NULL_ROW_COUNT },
        (_, index) => `a-null-${String(index).padStart(4, "0")}`
      );
      for (const id of nullIds) {
        await insertEvent(db, id, null, "tool_use", null);
      }
      await insertEvent(db, "b-dated", T1, "tool_use", null);
      const pages = await db.prisma.read((reader) =>
        collect(eventPages(reader, SESSION_ID))
      );
      expect(pages.length).toBeGreaterThan(1);
      expect(pages[0]?.at(-1)?.created_at).toBeNull();
      expect(pages.flat().map((row) => row.id)).toEqual([
        ...nullIds,
        "b-dated",
      ]);
    });
  });

  it("yields nothing for a session with no events", async () => {
    await withDatabase("no-events", async (db) => {
      const pages = await db.prisma.read((reader) =>
        collect(eventPages(reader, SESSION_ID))
      );
      expect(pages).toEqual([]);
    });
  });
});

describe("timelineEventPages", () => {
  it("orders same-timestamp prefix rows user, assistant, tool, then plain", async () => {
    await withDatabase("rank", async (db) => {
      await insertEvent(db, "e1-plain", T1, "tool_use", null);
      await insertEvent(db, "e2-tool", T1, "tool_use", "Bash");
      await insertEvent(db, "e3-assistant", T1, "AssistantMessage", null);
      await insertEvent(db, "e4-user", T1, "UserMessage", null);
      await insertEvent(db, "e5-later", T2, "tool_use", null);
      const pages = await db.prisma.read((reader) =>
        collect(timelineEventPages(reader, SESSION_ID))
      );
      expect(pages.map((page) => page.map((row) => row.id))).toEqual([
        ["e4-user", "e3-assistant", "e2-tool", "e1-plain"],
        ["e5-later"],
      ]);
    });
  });

  it("stops without yielding when the last row of a page has an empty created_at", async () => {
    await withDatabase("empty-boundary", async (db) => {
      await insertEvent(db, "only-empty", "", "tool_use", null);
      const pages = await db.prisma.read((reader) =>
        collect(timelineEventPages(reader, SESSION_ID))
      );
      expect(pages).toEqual([]);
    });
  });
});

async function collect(
  pages: AsyncGenerator<SqliteEventRow[]>
): Promise<SqliteEventRow[][]> {
  const out: SqliteEventRow[][] = [];
  for await (const page of pages) {
    out.push(page);
  }
  return out;
}

async function insertEvent(
  db: TestDb,
  id: string,
  createdAt: string | null,
  eventType: string,
  toolName: string | null
): Promise<void> {
  await db.run(
    `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    id,
    SESSION_ID,
    eventType,
    toolName,
    createdAt
  );
}

async function withDatabase(
  slug: string,
  run: (db: TestDb) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), `iss-14203-${slug}-`));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    await insertSqliteSession(db, SESSION_ID);
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
