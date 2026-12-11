import { randomUUID } from "node:crypto";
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

const DATABASE_URL = process.env.DATABASE_URL;

const MIGRATION =
  "20260916120000_iss5081_clear_retained_plaintext_integration_tokens";

function shippedMigrationSql(): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "prisma",
      "migrations",
      MIGRATION,
      "migration.sql"
    ),
    "utf8"
  );
}

type TokenColumns = {
  access_token: string | null;
  refresh_token: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
};

const PLAINTEXT_ACCESS = "plaintext-access-token";
const PLAINTEXT_REFRESH = "plaintext-refresh-token";
const CIPHERTEXT_ACCESS = "ciphertext-access-token";
const CIPHERTEXT_REFRESH = "ciphertext-refresh-token";

describe.skipIf(!DATABASE_URL)("ISS-5081 retained-plaintext clearing", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  beforeEach(async () => {
    await client.query("BEGIN");
    await client.query(
      `ALTER TABLE "google_integrations" ADD COLUMN "access_token" TEXT,
         ADD COLUMN "refresh_token" TEXT`
    );
    await client.query(
      `ALTER TABLE "linear_integrations" ADD COLUMN "access_token" TEXT,
         ADD COLUMN "refresh_token" TEXT`
    );
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  type SeedRow = (columns: Partial<TokenColumns>) => Promise<string>;

  const seedGoogle: SeedRow = async (columns) => {
    const id = randomUUID();
    await client.query(
      `INSERT INTO "google_integrations"
           ("id", "organization_id", "google_user_id", "access_token",
            "refresh_token", "access_token_encrypted", "refresh_token_encrypted",
            "updated_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
      [
        id,
        randomUUID(),
        `google-user-${randomUUID()}`,
        columns.access_token ?? null,
        columns.refresh_token ?? null,
        columns.access_token_encrypted ?? null,
        columns.refresh_token_encrypted ?? null,
      ]
    );
    return id;
  };

  const seedLinear: SeedRow = async (columns) => {
    const id = randomUUID();
    await client.query(
      `INSERT INTO "linear_integrations"
           ("id", "organization_id", "linear_org_id", "linear_org_name",
            "access_token", "refresh_token", "access_token_encrypted",
            "refresh_token_encrypted", "updated_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
      [
        id,
        randomUUID(),
        `lin-org-${randomUUID()}`,
        "Acme",
        columns.access_token ?? null,
        columns.refresh_token ?? null,
        columns.access_token_encrypted ?? null,
        columns.refresh_token_encrypted ?? null,
      ]
    );
    return id;
  };

  function readRow(table: string, id: string): Promise<TokenColumns> {
    return client
      .query<TokenColumns>(
        `SELECT "access_token", "refresh_token", "access_token_encrypted",
                  "refresh_token_encrypted"
             FROM "${table}" WHERE "id" = $1`,
        [id]
      )
      .then((result) => result.rows[0]);
  }

  it.each([
    ["google_integrations", seedGoogle],
    ["linear_integrations", seedLinear],
  ] as [string, SeedRow][])(
    "clears only the retained plaintext on %s",
    async (table, seed) => {
      const retained = await seed({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: PLAINTEXT_REFRESH,
        access_token_encrypted: CIPHERTEXT_ACCESS,
        refresh_token_encrypted: CIPHERTEXT_REFRESH,
      });
      const plaintextOnly = await seed({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: PLAINTEXT_REFRESH,
      });
      const refreshStranded = await seed({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: PLAINTEXT_REFRESH,
        access_token_encrypted: CIPHERTEXT_ACCESS,
      });
      const encryptedOnly = await seed({
        access_token_encrypted: CIPHERTEXT_ACCESS,
        refresh_token_encrypted: CIPHERTEXT_REFRESH,
      });
      const accessStranded = await seed({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: PLAINTEXT_REFRESH,
        refresh_token_encrypted: CIPHERTEXT_REFRESH,
      });
      const emptyCiphertext = await seed({
        access_token: PLAINTEXT_ACCESS,
        access_token_encrypted: "",
      });
      const emptyRefreshCiphertext = await seed({
        refresh_token: PLAINTEXT_REFRESH,
        refresh_token_encrypted: "",
      });

      await client.query(shippedMigrationSql());

      expect(await readRow(table, retained)).toEqual({
        access_token: null,
        refresh_token: null,
        access_token_encrypted: CIPHERTEXT_ACCESS,
        refresh_token_encrypted: CIPHERTEXT_REFRESH,
      });
      expect(await readRow(table, plaintextOnly)).toEqual({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: PLAINTEXT_REFRESH,
        access_token_encrypted: null,
        refresh_token_encrypted: null,
      });
      expect(await readRow(table, refreshStranded)).toEqual({
        access_token: null,
        refresh_token: PLAINTEXT_REFRESH,
        access_token_encrypted: CIPHERTEXT_ACCESS,
        refresh_token_encrypted: null,
      });
      expect(await readRow(table, encryptedOnly)).toEqual({
        access_token: null,
        refresh_token: null,
        access_token_encrypted: CIPHERTEXT_ACCESS,
        refresh_token_encrypted: CIPHERTEXT_REFRESH,
      });
      expect(await readRow(table, accessStranded)).toEqual({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: null,
        access_token_encrypted: null,
        refresh_token_encrypted: CIPHERTEXT_REFRESH,
      });
      expect(await readRow(table, emptyCiphertext)).toEqual({
        access_token: PLAINTEXT_ACCESS,
        refresh_token: null,
        access_token_encrypted: "",
        refresh_token_encrypted: null,
      });
      expect(await readRow(table, emptyRefreshCiphertext)).toEqual({
        access_token: null,
        refresh_token: PLAINTEXT_REFRESH,
        access_token_encrypted: null,
        refresh_token_encrypted: "",
      });
    }
  );

  it("is idempotent: a second run leaves every column exactly as the first did", async () => {
    const retained = await seedGoogle({
      access_token: PLAINTEXT_ACCESS,
      refresh_token: PLAINTEXT_REFRESH,
      access_token_encrypted: CIPHERTEXT_ACCESS,
      refresh_token_encrypted: CIPHERTEXT_REFRESH,
    });
    const plaintextOnly = await seedGoogle({
      access_token: PLAINTEXT_ACCESS,
      refresh_token: PLAINTEXT_REFRESH,
    });

    await client.query(shippedMigrationSql());
    const afterFirst = {
      retained: await readRow("google_integrations", retained),
      plaintextOnly: await readRow("google_integrations", plaintextOnly),
    };

    await client.query(shippedMigrationSql());

    expect({
      retained: await readRow("google_integrations", retained),
      plaintextOnly: await readRow("google_integrations", plaintextOnly),
    }).toEqual(afterFirst);
    expect(afterFirst.retained.access_token).toBeNull();
    expect(afterFirst.plaintextOnly.access_token).toBe(PLAINTEXT_ACCESS);
  });
});
