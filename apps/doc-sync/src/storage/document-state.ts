import { REALTIME_TOKEN_TTL_SECONDS } from "@repo/realtime-contract/token";
import type pg from "pg";
import { applyUpdate, Doc, encodeStateAsUpdate } from "yjs";
import { HEALTH_PROBE_TIMEOUT_MS } from "../http/health-probe";

export async function loadDocumentState(
  pool: pg.Pool,
  name: string
): Promise<Uint8Array | null> {
  const { rows } = await pool.query<{ state: Buffer }>(
    "SELECT state FROM document_state WHERE name = $1",
    [name]
  );
  return rows[0] ? new Uint8Array(rows[0].state) : null;
}

export async function saveDocumentState(
  pool: pg.Pool,
  name: string,
  update: Uint8Array
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))",
      [name]
    );
    if (!(await isDocumentDeleted(client, name))) {
      let attempt = 0;
      while (!(await insertOrMerge(client, name, update))) {
        attempt += 1;
        if (attempt >= SAVE_ATTEMPTS) {
          throw new Error(
            `document_state row ${name} was deleted under ${SAVE_ATTEMPTS} consecutive saves`
          );
        }
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteDocumentState(
  pool: pg.Pool,
  name: string
): Promise<boolean> {
  const { rowCount } = await pool.query(
    "DELETE FROM document_state WHERE name = $1 RETURNING name",
    [name]
  );
  return (rowCount ?? 0) > 0;
}

export async function documentStateExists(
  pool: pg.Pool,
  name: string
): Promise<boolean> {
  const { rowCount } = await pool.query(
    "SELECT 1 FROM document_state WHERE name = $1 LIMIT 1",
    [name]
  );
  return (rowCount ?? 0) > 0;
}

const SAVE_ATTEMPTS = 3;

async function insertOrMerge(
  client: pg.PoolClient,
  name: string,
  update: Uint8Array
): Promise<boolean> {
  const inserted = await client.query(
    `INSERT INTO document_state (name, state) VALUES ($1, $2)
     ON CONFLICT (name) DO NOTHING
     RETURNING name`,
    [name, Buffer.from(update)]
  );
  if (inserted.rowCount !== 0) {
    return true;
  }
  const { rows } = await client.query<{ state: Buffer }>(
    "SELECT state FROM document_state WHERE name = $1 FOR UPDATE",
    [name]
  );
  const stored = rows[0]?.state;
  if (!stored) {
    return false;
  }
  await client.query(
    `UPDATE document_state SET state = $2, updated_at = now()
     WHERE name = $1`,
    [name, Buffer.from(merged(new Uint8Array(stored), update))]
  );
  return true;
}

function merged(stored: Uint8Array, update: Uint8Array): Uint8Array {
  const doc = new Doc({ gc: true });
  try {
    applyUpdate(doc, stored);
    applyUpdate(doc, update);
    return encodeStateAsUpdate(doc);
  } finally {
    doc.destroy();
  }
}

export async function loadDocumentStateUnlessDeleted(
  pool: pg.Pool,
  name: string
): Promise<Uint8Array | null> {
  const { rows } = await pool.query<{ state: Buffer }>(
    `SELECT state FROM document_state
     WHERE name = $1 AND NOT EXISTS (${DELETED_WITHIN_TTL})`,
    [name, DELETED_DOCUMENT_TTL_SECONDS]
  );
  return rows[0] ? new Uint8Array(rows[0].state) : null;
}

export async function markDocumentDeleted(
  pool: pg.Pool,
  name: string
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [name]
    );
    await client.query(
      `INSERT INTO deleted_document (name) VALUES ($1)
       ON CONFLICT (name) DO UPDATE SET deleted_at = EXCLUDED.deleted_at`,
      [name]
    );
    await client.query(
      `DELETE FROM deleted_document
       WHERE name IN (
         SELECT name FROM deleted_document
         WHERE deleted_at <= now() - $1 * interval '1 second'
         FOR UPDATE SKIP LOCKED
       )`,
      [DELETED_DOCUMENT_TTL_SECONDS]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function isDocumentDeleted(
  queryable: pg.Pool | pg.PoolClient,
  name: string
): Promise<boolean> {
  const { rowCount } = await queryable.query(DELETED_WITHIN_TTL, [
    name,
    DELETED_DOCUMENT_TTL_SECONDS,
  ]);
  return (rowCount ?? 0) > 0;
}

export async function isDocumentDeletedBounded(
  pool: pg.Pool,
  name: string
): Promise<boolean> {
  const query = {
    text: DELETED_WITHIN_TTL,
    values: [name, DELETED_DOCUMENT_TTL_SECONDS],
    query_timeout: HEALTH_PROBE_TIMEOUT_MS,
  };
  const { rowCount } = await pool.query(query);
  return (rowCount ?? 0) > 0;
}

export const DELETED_DOCUMENT_TTL_SECONDS = REALTIME_TOKEN_TTL_SECONDS;

const DELETED_WITHIN_TTL = `SELECT 1 FROM deleted_document
  WHERE name = $1 AND deleted_at > now() - $2 * interval '1 second'`;
