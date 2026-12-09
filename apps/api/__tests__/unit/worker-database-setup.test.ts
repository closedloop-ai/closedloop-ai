/**
 * ISS-13872. Executes `worker-database.setup.ts` itself, the file the
 * integration config runs in every worker, so the wiring from `inject` and
 * `VITEST_POOL_ID` to the worker's clone and `DATABASE_URL` is pinned and not
 * only the helpers it calls. ISS-15064 added its last step, the vacuum of the
 * worker's clone.
 */
import { afterAll, describe, expect, it, vi } from "vitest";

const originalEnv = vi.hoisted(() => {
  const keys = [
    "DATABASE_URL",
    "MIGRATE_DATABASE_URL",
    "VITEST_POOL_ID",
  ] as const;
  const saved = keys.map((key) => [key, process.env[key]] as const);
  process.env.DATABASE_URL =
    "postgresql://runtime:pw@db.local:5433/testdb?schema=public";
  process.env.MIGRATE_DATABASE_URL =
    "postgresql://migrator:pw@db.local:5433/testdb";
  process.env.VITEST_POOL_ID = "2";
  return saved;
});
const created = vi.hoisted(() => [] as string[]);
const connections = vi.hoisted(() => [] as string[]);

vi.mock("vitest", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  inject: () => ["testdb_7_w1", "testdb_7_w2"],
}));
vi.mock("@/__tests__/support/integration/migration-upgrade-harness", () => ({
  createDatabase: (_base: URL, name: string, template: string) => {
    created.push(`${name} from ${template}`);
    return Promise.resolve();
  },
  dropDatabase: () => Promise.resolve(),
  listDatabases: () => Promise.resolve(["postgres", "testdb"]),
}));
// Postgres for the vacuum: `pg`'s Client is faked, so the real fixture-db code
// picks the URL; it records which database it connected to and reports no table
// due.
vi.mock("pg", () => {
  class Client {
    constructor(config: { connectionString: string }) {
      connections.push(config.connectionString);
    }
    connect() {
      return Promise.resolve();
    }
    end() {
      return Promise.resolve();
    }
    query() {
      return Promise.resolve({ rows: [], rowCount: 0 });
    }
  }
  return { Client, default: { Client } };
});

import "@/__tests__/support/integration/worker-database.setup";

describe("worker-database.setup.ts", () => {
  afterAll(() => {
    for (const [key, value] of originalEnv) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });

  it("clones the source for this worker's VITEST_POOL_ID and points its connections at the clone", () => {
    expect(created).toEqual(["testdb_7_w2 from testdb"]);
    expect(process.env.DATABASE_URL).toBe(
      "postgresql://runtime:pw@db.local:5433/testdb_7_w2?schema=public"
    );
    expect(process.env.MIGRATE_DATABASE_URL).toBe(
      "postgresql://migrator:pw@db.local:5433/testdb_7_w2"
    );
  });

  it("then vacuums the clone it pointed at, once", () => {
    expect(connections).toEqual([
      "postgresql://migrator:pw@db.local:5433/testdb_7_w2",
    ]);
  });
});
