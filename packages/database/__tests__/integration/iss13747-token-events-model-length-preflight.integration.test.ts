import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { TOKEN_EVENT_MODEL_MAX_BYTES } from "../../token-event-model-bytes";

const preflightSql = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "..",
    "prisma",
    "migrations",
    "20261112090326_iss13747_token_events_model_length_preflight",
    "migration.sql"
  ),
  "utf8"
);
const databaseUrl = process.env.DATABASE_URL;
const PROGRAM_LIMIT_EXCEEDED = "54000";

describe.skipIf(!databaseUrl)("ISS-13747 token-event model preflight", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  beforeEach(async () => {
    await client.query("BEGIN");
    await client.query(
      `CREATE TEMP TABLE agent_session_token_events (
         agent_session_id uuid NOT NULL,
         model text NOT NULL,
         event_created_at timestamp(3) NOT NULL
       )`
    );
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  it("refuses the deploy, naming the row count, when stored models are longer than the index holds", async () => {
    await insertModel(client, TOKEN_EVENT_MODEL_MAX_BYTES + 1);
    await insertModel(client, TOKEN_EVENT_MODEL_MAX_BYTES + 1);
    await insertModel(client, TOKEN_EVENT_MODEL_MAX_BYTES);

    await expect(client.query(preflightSql)).rejects.toThrow(
      `ISS-13747: 2 agent_session_token_events rows have a model longer than ${TOKEN_EVENT_MODEL_MAX_BYTES} bytes`
    );
  });

  it("passes a model the index holds, and the index refuses one byte more", async () => {
    await insertModel(client, TOKEN_EVENT_MODEL_MAX_BYTES);

    await client.query(preflightSql);
    await client.query(
      `CREATE INDEX ON agent_session_token_events
         (agent_session_id, model, event_created_at)`
    );
    await expect(
      insertModel(client, TOKEN_EVENT_MODEL_MAX_BYTES + 1)
    ).rejects.toMatchObject({ code: PROGRAM_LIMIT_EXCEEDED });
  });
});

async function insertModel(client: Client, bytes: number): Promise<void> {
  await client.query(
    `INSERT INTO agent_session_token_events
       VALUES (gen_random_uuid(), $1, now())`,
    [randomBytes(bytes).toString("base64url").slice(0, bytes)]
  );
}
