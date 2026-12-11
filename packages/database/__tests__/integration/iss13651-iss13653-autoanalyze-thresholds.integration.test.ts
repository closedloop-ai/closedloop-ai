import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DATABASE_URL = process.env.DATABASE_URL;

const EXPECTED_RELOPTIONS: Record<string, string[]> = {
  agent_component_session_usage: ["autovacuum_analyze_scale_factor=8.28"],
  search_document: ["autovacuum_analyze_scale_factor=4.80"],
};

describe.skipIf(!DATABASE_URL)(
  "ISS-13651 / ISS-13653 autoanalyze storage parameters",
  () => {
    let client: Client;

    beforeAll(async () => {
      client = new Client({ connectionString: DATABASE_URL });
      await client.connect();
    });

    afterAll(async () => {
      await client.end();
    });

    it.each(Object.entries(EXPECTED_RELOPTIONS))(
      "sets exactly the analyze scale factor on %s",
      async (table, expected) => {
        const { rows } = await client.query<{ reloptions: string[] | null }>(
          "SELECT reloptions FROM pg_class WHERE oid = to_regclass($1)",
          [`public.${table}`]
        );

        expect(rows).toHaveLength(1);
        expect([...(rows[0].reloptions ?? [])].sort()).toEqual(expected);
      }
    );
  }
);
