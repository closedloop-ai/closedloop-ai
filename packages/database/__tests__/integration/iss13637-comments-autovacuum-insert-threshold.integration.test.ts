import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DATABASE_URL = process.env.DATABASE_URL;

const EXPECTED_COMMENTS_RELOPTIONS = [
  "autovacuum_vacuum_insert_scale_factor=0",
  "autovacuum_vacuum_insert_threshold=830",
];

describe.skipIf(!DATABASE_URL)(
  "ISS-13637 comments autovacuum storage parameters",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    it("sets exactly the insert trigger on comments", async () => {
      const { rows } = await client.query<{ reloptions: string[] | null }>(
        "SELECT reloptions FROM pg_class WHERE oid = 'public.comments'::regclass"
      );

      expect(rows).toHaveLength(1);
      expect([...(rows[0].reloptions ?? [])].sort()).toEqual(
        EXPECTED_COMMENTS_RELOPTIONS
      );
    });
  }
);
