import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DATABASE_URL = process.env.DATABASE_URL;

const EXPECTED_ATTOPTIONS: Record<string, string[]> = {
  agent_session_id: ["n_distinct=-0.016"],
  source_identity: ["n_distinct=-0.9249"],
};

const HOT_KEYS = 10;
const HOT_ROWS_PER_KEY = 1000;
const TAIL_KEYS = 10_000;
const ROWS = HOT_KEYS * HOT_ROWS_PER_KEY + TAIL_KEYS;
const DISTINCT_KEYS = HOT_KEYS + TAIL_KEYS;

const WRONG_FIXED_N_DISTINCT = 100;
const DERIVED_RATIO_N_DISTINCT = -(DISTINCT_KEYS / ROWS);

const keySql = (index: string) =>
  `('00000000-0000-7000-8000-' || lpad(to_hex(${index}), 12, '0'))::uuid`;
const keyLiteral = (key: number) =>
  `'00000000-0000-7000-8000-${key.toString(16).padStart(12, "0")}'::uuid`;

describe.skipIf(!DATABASE_URL)("ISS-14474 n_distinct overrides", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it.each(Object.entries(EXPECTED_ATTOPTIONS))(
    "sets exactly the n_distinct ratio on agent_session_token_events.%s",
    async (column, expected) => {
      const { rows } = await client.query<{ attoptions: string[] | null }>(
        `SELECT attoptions
           FROM pg_attribute
          WHERE attrelid = to_regclass($1)
            AND attname = $2`,
        ["public.agent_session_token_events", column]
      );

      expect(rows).toHaveLength(1);
      expect(
        rows[0].attoptions?.filter((option) => option.startsWith("n_distinct="))
      ).toEqual(expected);
    }
  );

  it("plans a tail key's rows from the derived ratio, and from a fixed count does not", async () => {
    await client.query(
      "CREATE TEMP TABLE iss14474_probe (session_id uuid NOT NULL)"
    );
    await client.query(
      `INSERT INTO iss14474_probe (session_id)
       SELECT ${keySql("1 + i % $1")}
         FROM generate_series(1, $2) AS s(i)`,
      [HOT_KEYS, HOT_KEYS * HOT_ROWS_PER_KEY]
    );
    await client.query(
      `INSERT INTO iss14474_probe (session_id)
       SELECT ${keySql("$1 + i")}
         FROM generate_series(1, $2) AS s(i)`,
      [HOT_KEYS, TAIL_KEYS]
    );
    await client.query("ANALYZE iss14474_probe");

    const mcv = await client.query<{ keys: number; share: number }>(
      `SELECT array_length(most_common_vals, 1) AS keys,
              (SELECT sum(f) FROM unnest(most_common_freqs) AS f) AS share
         FROM pg_stats
        WHERE tablename = 'iss14474_probe' AND attname = 'session_id'`
    );

    expect(mcv.rows[0]?.keys).toBe(HOT_KEYS);
    expect(mcv.rows[0]?.share).toBeCloseTo(0.5, 6);
    expect(await estimateFor(WRONG_FIXED_N_DISTINCT)).toEqual({
      estimated: 111,
      actual: 1,
    });
    expect(await estimateFor(DERIVED_RATIO_N_DISTINCT)).toEqual({
      estimated: 1,
      actual: 1,
    });
  });

  async function estimateFor(nDistinct: number) {
    await client.query(
      `ALTER TABLE iss14474_probe
         ALTER COLUMN session_id SET (n_distinct = ${nDistinct})`
    );
    await client.query("ANALYZE iss14474_probe");
    const { rows } = await client.query<{ "QUERY PLAN": PlanRoot }>(
      `EXPLAIN (ANALYZE, FORMAT JSON)
       SELECT 1 FROM iss14474_probe
        WHERE session_id = ${keyLiteral(DISTINCT_KEYS)}`
    );
    const { Plan: plan } = rows[0]["QUERY PLAN"][0];
    return { estimated: plan["Plan Rows"], actual: plan["Actual Rows"] };
  }
});

type PlanRoot = [{ Plan: { "Plan Rows": number; "Actual Rows": number } }];
