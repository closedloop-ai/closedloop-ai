import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import {
  DELETED_DOCUMENT_TTL_SECONDS,
  deleteDocumentState,
  isDocumentDeleted,
  loadDocumentState,
  loadDocumentStateUnlessDeleted,
  markDocumentDeleted,
  saveDocumentState,
} from "../storage/document-state";
import { pgDocumentStorage } from "../storage/document-storage";
import { MIGRATIONS_DIR, runMigrations } from "../storage/migrate";
import { integrationPg } from "./integration/integration-env";
import {
  createTestSchema,
  type TestSchema,
  waitFor,
} from "./integration/test-schema";

const TEXT = "content";
const NAME = "doc-deleted";
const OTHER = "doc-kept";

function stateWith(text: string): Uint8Array {
  const doc = new Doc();
  doc.getText(TEXT).insert(0, text);
  return encodeStateAsUpdate(doc);
}

function textOf(state: Uint8Array | null): string {
  const doc = new Doc();
  if (state) {
    applyUpdate(doc, state);
  }
  return doc.getText(TEXT).toString();
}

async function ageTombstone(
  pool: pg.Pool,
  name: string,
  seconds: number
): Promise<void> {
  await pool.query(
    `UPDATE deleted_document
     SET deleted_at = now() - $2 * interval '1 second' WHERE name = $1`,
    [name, seconds]
  );
}

async function tombstoned(pool: pg.Pool): Promise<string[]> {
  const { rows } = await pool.query<{ name: string }>(
    "SELECT name FROM deleted_document ORDER BY name"
  );
  return rows.map((row) => row.name);
}

describe.skipIf(!integrationPg)("the deleted_document tombstones", () => {
  let schema: TestSchema;
  let pool: pg.Pool;

  beforeEach(async () => {
    if (!integrationPg) {
      return;
    }
    schema = await createTestSchema(integrationPg);
    pool = schema.connect();
    await runMigrations(pool, MIGRATIONS_DIR);
  });

  afterEach(async () => {
    await schema?.drop();
  });

  describe("0003_deleted_document", () => {
    it("creates the table: a text name primary key and a non-null deleted_at defaulting to now()", async () => {
      const { rows: columns } = await pool.query(
        `SELECT column_name, data_type, is_nullable, column_default
         FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = 'deleted_document'
         ORDER BY ordinal_position`
      );
      const { rows: constraints } = await pool.query(
        `SELECT contype, pg_get_constraintdef(oid) AS definition
         FROM pg_constraint WHERE conrelid = 'deleted_document'::regclass`
      );

      expect(columns).toEqual([
        {
          column_name: "name",
          data_type: "text",
          is_nullable: "NO",
          column_default: null,
        },
        {
          column_name: "deleted_at",
          data_type: "timestamp with time zone",
          is_nullable: "NO",
          column_default: "now()",
        },
      ]);
      expect(constraints).toEqual([
        { contype: "p", definition: "PRIMARY KEY (name)" },
      ]);
    });

    it("indexes deleted_at for the trim, and nothing else beyond the key", async () => {
      const { rows } = await pool.query<{ name: string; definition: string }>(
        `SELECT indexname AS name, indexdef AS definition FROM pg_indexes
         WHERE schemaname = current_schema() AND tablename = 'deleted_document'
         ORDER BY indexname`
      );

      expect(rows.map(({ name }) => name)).toEqual([
        "deleted_document_deleted_at_idx",
        "deleted_document_pkey",
      ]);
      expect(rows[0]?.definition).toMatch(DELETED_AT_INDEX);
    });

    it("refuses a second row for one name", async () => {
      await pool.query("INSERT INTO deleted_document (name) VALUES ($1)", [
        NAME,
      ]);

      await expect(
        pool.query("INSERT INTO deleted_document (name) VALUES ($1)", [NAME])
      ).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
    });
  });

  it("refuses fetch and store for a tombstoned name while its row is kept, and leaves other names alone", async () => {
    await saveDocumentState(pool, NAME, stateWith("before"));
    await saveDocumentState(pool, OTHER, stateWith("other"));
    const storage = pgDocumentStorage(pool);

    await storage.markDeleted(NAME);
    await storage.store(NAME, stateWith("after"));
    await storage.store(OTHER, stateWith(" more"));

    await expect(storage.isDeleted(NAME)).resolves.toBe(true);
    await expect(storage.isDeleted(OTHER)).resolves.toBe(false);
    await expect(storage.fetch(NAME)).resolves.toBeNull();
    expect(textOf(await loadDocumentState(pool, NAME))).toBe("before");
    expect(textOf(await storage.fetch(OTHER))).toContain("more");
  });

  it("stores nothing for a tombstoned name whose row was deleted, so the row stays gone", async () => {
    await saveDocumentState(pool, NAME, stateWith("before"));
    await markDocumentDeleted(pool, NAME);
    await deleteDocumentState(pool, NAME);

    await saveDocumentState(pool, NAME, stateWith("late store"));

    await expect(loadDocumentState(pool, NAME)).resolves.toBeNull();
  });

  it("holds a tombstone for the token lifetime, then fetches and stores again", async () => {
    await saveDocumentState(pool, NAME, stateWith("kept"));
    await markDocumentDeleted(pool, NAME);
    await ageTombstone(pool, NAME, DELETED_DOCUMENT_TTL_SECONDS - 1);

    await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(true);
    await expect(
      loadDocumentStateUnlessDeleted(pool, NAME)
    ).resolves.toBeNull();

    await ageTombstone(pool, NAME, DELETED_DOCUMENT_TTL_SECONDS);
    await saveDocumentState(pool, NAME, stateWith(" again"));

    await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(false);
    const text = textOf(await loadDocumentStateUnlessDeleted(pool, NAME));
    expect(text).toContain("kept");
    expect(text).toContain("again");
  });

  it("restarts a repeated delete's lifetime, and trims expired tombstones on each delete", async () => {
    await markDocumentDeleted(pool, NAME);
    await markDocumentDeleted(pool, OTHER);
    await ageTombstone(pool, NAME, DELETED_DOCUMENT_TTL_SECONDS);
    await ageTombstone(pool, OTHER, DELETED_DOCUMENT_TTL_SECONDS);
    await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(false);

    await markDocumentDeleted(pool, NAME);

    await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(true);
    await expect(tombstoned(pool)).resolves.toEqual([NAME]);
  });

  it("trims past a row another delete is refreshing, so two refreshes of expired tombstones cannot deadlock", async () => {
    await markDocumentDeleted(pool, NAME);
    await markDocumentDeleted(pool, OTHER);
    await ageTombstone(pool, NAME, DELETED_DOCUMENT_TTL_SECONDS);
    await ageTombstone(pool, OTHER, DELETED_DOCUMENT_TTL_SECONDS);
    const otherDelete = await pool.connect();
    try {
      await otherDelete.query("BEGIN");
      await otherDelete.query(
        "UPDATE deleted_document SET deleted_at = now() WHERE name = $1",
        [OTHER]
      );

      await markDocumentDeleted(pool, NAME);

      await otherDelete.query("COMMIT");
    } finally {
      otherDelete.release();
    }

    await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(true);
    await expect(isDocumentDeleted(pool, OTHER)).resolves.toBe(true);
  }, 10_000);

  it("rejects a tombstone read the database stalls, and answers again once it stops", async () => {
    const storage = pgDocumentStorage(pool);
    const stall = await pool.connect();
    try {
      await stall.query("BEGIN");
      await stall.query("LOCK TABLE deleted_document IN ACCESS EXCLUSIVE MODE");

      await expect(storage.isDeleted(NAME)).rejects.toThrow(
        "Query read timeout"
      );

      await stall.query("ROLLBACK");
    } finally {
      stall.release();
    }

    await expect(storage.isDeleted(NAME)).resolves.toBe(false);
  }, 10_000);

  it("waits for a save holding the name's lock before tombstoning it", async () => {
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query(
        "SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))",
        [NAME]
      );
      let settled = false;
      const marking = markDocumentDeleted(pool, NAME).finally(() => {
        settled = true;
      });
      await waitFor(async () => {
        const { rows } = await pool.query<{ waiting: number }>(
          `SELECT count(*)::int AS waiting FROM pg_locks, hashtextextended($1, 0) AS key
           WHERE locktype = 'advisory' AND mode = 'ExclusiveLock' AND NOT granted
             AND classid::bigint = (key >> 32) & 4294967295
             AND objid::bigint = key & 4294967295
             AND database = (
               SELECT oid FROM pg_database WHERE datname = current_database()
             )`,
          [NAME]
        );
        return rows[0]?.waiting === 1;
      }, "the tombstone to queue on the save's lock");
      expect(settled).toBe(false);
      await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(false);

      await holder.query("COMMIT");
      await marking;
    } finally {
      holder.release();
    }

    await expect(isDocumentDeleted(pool, NAME)).resolves.toBe(true);
  });
});

const UNIQUE_VIOLATION = "23505";
const DELETED_AT_INDEX =
  /^CREATE INDEX deleted_document_deleted_at_idx ON \S+\.deleted_document USING btree \(deleted_at\)$/;
