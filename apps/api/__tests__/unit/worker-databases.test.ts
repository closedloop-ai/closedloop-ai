import { spawnSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import setupWorkerDatabases, {
  cloneWorkerDatabase,
  pointAtWorkerDatabase,
  prepareWorkerDatabase,
} from "@/__tests__/support/integration/worker-databases";

const harness = vi.hoisted(() => ({
  calls: [] as string[],
  databases: [] as string[],
  createErrors: new Map<string, unknown>(),
}));
vi.mock("@/__tests__/support/integration/migration-upgrade-harness", () => ({
  createDatabase: (_base: URL, name: string, template: string) => {
    harness.calls.push(`create ${name} from ${template}`);
    if (harness.createErrors.has(name)) {
      return Promise.reject(harness.createErrors.get(name));
    }
    harness.databases.push(name);
    return Promise.resolve();
  },
  dropDatabase: (_base: URL, name: string) => {
    harness.calls.push(`drop ${name}`);
    const index = harness.databases.indexOf(name);
    if (index !== -1) {
      harness.databases.splice(index, 1);
    }
    return Promise.resolve();
  },
  listDatabases: () => Promise.resolve([...harness.databases]),
}));
vi.mock("dotenv", () => ({ config: () => ({}) }));
// ISS-15064. Postgres for the vacuum: `pg`'s Client is faked, so the real
// fixture-db code picks the URL and the test reads which database it connected
// to. It answers the due-table read with `dueTables`, the ownership read with
// `unownedTables`, and records every statement. Which tables are due is decided
// by SQL, so that is asserted against a real database in
// worker-database-vacuum.integration.test.ts.
const pgFake = vi.hoisted(() => ({
  connections: [] as string[],
  dueTables: [] as string[],
  unownedTables: [] as string[],
  statements: [] as string[],
}));
vi.mock("pg", () => {
  class Client {
    constructor(config: { connectionString: string }) {
      pgFake.connections.push(config.connectionString);
    }
    connect() {
      return Promise.resolve();
    }
    end() {
      return Promise.resolve();
    }
    query(sql: string) {
      pgFake.statements.push(sql);
      let tables: string[] = [];
      if (sql.includes("pg_stat_user_tables")) {
        tables = pgFake.dueTables;
      }
      if (sql.includes("pg_has_role")) {
        tables = pgFake.unownedTables;
      }
      const rows = tables.map((tableName) => ({ tableName }));
      return Promise.resolve({ rows, rowCount: rows.length });
    }
  }
  return { Client, default: { Client } };
});

const BASE_ENV = { NODE_ENV: "test" } as const;
const RUNTIME_URL =
  "postgresql://runtime:pw@db.local:5433/testdb?schema=public";
const DECOY_URL = "postgresql://decoy:pw@elsewhere.local:5432/decoydb";
const MIGRATOR_URL = "postgresql://migrator:pw@db.local:5433/testdb";
const NO_DATABASE_FOR_POOL_RE = /No per-worker database for VITEST_POOL_ID=3/;
const OVER_IDENTIFIER_LIMIT_RE = /over Postgres' 63-byte identifier limit/;
const UNOWNED_VACUUM_RE =
  /cannot vacuum comments, because this connection does not own them/;
const SOURCE_IN_USE_RE =
  /test:integration clones "testdb" once per Vitest worker.+other sessions are connected to "testdb"/;

function fakeProject(maxWorkers: number) {
  const provided = new Map<string, unknown>();
  const project = {
    config: { maxWorkers },
    provide: (key: string, value: unknown) => {
      provided.set(key, value);
    },
  };
  return { project, provided };
}

beforeEach(() => {
  harness.calls.length = 0;
  harness.databases.length = 0;
  harness.createErrors.clear();
  pgFake.connections.length = 0;
  pgFake.dueTables = [];
  pgFake.unownedTables = [];
  pgFake.statements.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("pointAtWorkerDatabase", () => {
  it("moves both connections to the worker's database and keeps each one's credentials", () => {
    const env: NodeJS.ProcessEnv = {
      ...BASE_ENV,
      DATABASE_URL: RUNTIME_URL,
      MIGRATE_DATABASE_URL: MIGRATOR_URL,
    };

    pointAtWorkerDatabase(env, ["testdb_w1", "testdb_w2"], "2");

    expect(env.DATABASE_URL).toBe(
      "postgresql://runtime:pw@db.local:5433/testdb_w2?schema=public"
    );
    expect(env.MIGRATE_DATABASE_URL).toBe(
      "postgresql://migrator:pw@db.local:5433/testdb_w2"
    );
  });

  it("leaves an unset MIGRATE_DATABASE_URL unset", () => {
    const env: NodeJS.ProcessEnv = { ...BASE_ENV, DATABASE_URL: RUNTIME_URL };

    pointAtWorkerDatabase(env, ["testdb_w1"], "1");

    expect(env.MIGRATE_DATABASE_URL).toBeUndefined();
    expect(env.DATABASE_URL).toBe(
      "postgresql://runtime:pw@db.local:5433/testdb_w1?schema=public"
    );
  });

  it("keeps DATABASE_URL's own database when nothing was cloned", () => {
    const env: NodeJS.ProcessEnv = { ...BASE_ENV, DATABASE_URL: RUNTIME_URL };

    pointAtWorkerDatabase(env, [], "1");

    expect(env.DATABASE_URL).toBe(RUNTIME_URL);
  });

  it("refuses a worker the setup cloned no database for", () => {
    const env: NodeJS.ProcessEnv = { ...BASE_ENV, DATABASE_URL: RUNTIME_URL };

    expect(() =>
      pointAtWorkerDatabase(env, ["testdb_w1", "testdb_w2"], "3")
    ).toThrow(NO_DATABASE_FOR_POOL_RE);
    expect(env.DATABASE_URL).toBe(RUNTIME_URL);
  });
});

describe("setupWorkerDatabases", () => {
  let hadDatabaseUrl: boolean;
  let previousDatabaseUrl: string | undefined;

  beforeEach(() => {
    hadDatabaseUrl = Object.hasOwn(process.env, "DATABASE_URL");
    previousDatabaseUrl = process.env.DATABASE_URL;
  });

  afterEach(() => {
    if (hadDatabaseUrl) {
      process.env.DATABASE_URL = previousDatabaseUrl;
    } else {
      Reflect.deleteProperty(process.env, "DATABASE_URL");
    }
  });

  it("clones nothing up front, and a clone failing on a later worker still leaves every clone to the teardown", async () => {
    process.env.DATABASE_URL = RUNTIME_URL;
    const { project, provided } = fakeProject(3);
    const first = `testdb_${process.pid}_w1`;
    const second = `testdb_${process.pid}_w2`;
    const third = `testdb_${process.pid}_w3`;
    harness.createErrors.set(second, new Error("disk full"));

    const teardown = await setupWorkerDatabases(project);

    expect(harness.calls).toEqual([]);
    const names = provided.get("workerDatabaseNames");
    expect(names).toEqual([first, second, third]);

    const workerEnv = { ...BASE_ENV, DATABASE_URL: RUNTIME_URL };
    await cloneWorkerDatabase(workerEnv, [first, second, third], "1");
    await expect(
      cloneWorkerDatabase(workerEnv, [first, second, third], "2")
    ).rejects.toThrow("disk full");
    expect(harness.calls).toEqual([
      `create ${first} from testdb`,
      `create ${second} from testdb`,
    ]);

    harness.calls.length = 0;
    await teardown?.();
    expect(harness.calls).toEqual([
      `drop ${first}`,
      `drop ${second}`,
      `drop ${third}`,
    ]);
  });

  it("drops the clones of runs that are gone, this pid's included, and keeps a live run's and other databases", async () => {
    process.env.DATABASE_URL = RUNTIME_URL;
    const deadPid = spawnSync(process.execPath, ["-e", ""]).pid;
    harness.databases.push(
      "testdb",
      `testdb_${deadPid}_w1`,
      `testdb_${process.pid}_w2`,
      `testdb_${process.ppid}_w1`,
      "testdb_lane_iss1",
      `testdbx_${deadPid}_w1`
    );

    await setupWorkerDatabases(fakeProject(2).project);

    expect(harness.calls).toEqual([
      `drop testdb_${deadPid}_w1`,
      `drop testdb_${process.pid}_w2`,
    ]);
  });

  it("refuses a source name whose clone names Postgres would truncate, before dropping anything", async () => {
    const source = "d".repeat(63);
    process.env.DATABASE_URL = `postgresql://runtime:pw@db.local:5433/${source}`;
    harness.databases.push(source);

    await expect(setupWorkerDatabases(fakeProject(2).project)).rejects.toThrow(
      OVER_IDENTIFIER_LIMIT_RE
    );
    expect(harness.calls).toEqual([]);
  });

  it("clones nothing for a one-worker run", async () => {
    process.env.DATABASE_URL = RUNTIME_URL;
    const { project, provided } = fakeProject(1);

    const teardown = await setupWorkerDatabases(project);

    expect(harness.calls).toEqual([]);
    expect(provided.get("workerDatabaseNames")).toEqual([]);
    expect(teardown).toBeUndefined();
  });

  it("clones nothing without a database", async () => {
    Reflect.deleteProperty(process.env, "DATABASE_URL");
    const { project, provided } = fakeProject(4);

    await setupWorkerDatabases(project);

    expect(harness.calls).toEqual([]);
    expect(provided.get("workerDatabaseNames")).toEqual([]);
  });
});

describe("cloneWorkerDatabase", () => {
  const names = ["testdb_7_w1", "testdb_7_w2"];

  it("clones the source on the worker's first file and not again on its later files", async () => {
    const env = { ...BASE_ENV, DATABASE_URL: RUNTIME_URL };

    await cloneWorkerDatabase(env, names, "2");
    await cloneWorkerDatabase(env, names, "2");

    expect(harness.calls).toEqual(["create testdb_7_w2 from testdb"]);
  });

  it("names the source and test:integration when other sessions hold the source open", async () => {
    const inUse = Object.assign(
      new Error('source database "testdb" is being accessed by other users'),
      { code: "55006" }
    );
    harness.createErrors.set("testdb_7_w1", inUse);

    const failure = cloneWorkerDatabase(
      { ...BASE_ENV, DATABASE_URL: RUNTIME_URL },
      names,
      "1"
    );

    await expect(failure).rejects.toThrow(SOURCE_IN_USE_RE);
    await expect(failure).rejects.toMatchObject({ cause: inUse });
  });

  it("rethrows any other failure unchanged", async () => {
    const diskFull = Object.assign(new Error("could not extend file"), {
      code: "53100",
    });
    harness.createErrors.set("testdb_7_w1", diskFull);

    await expect(
      cloneWorkerDatabase(
        { ...BASE_ENV, DATABASE_URL: RUNTIME_URL },
        names,
        "1"
      )
    ).rejects.toBe(diskFull);
  });

  it("clones nothing when the setup named no clones", async () => {
    await cloneWorkerDatabase(
      { ...BASE_ENV, DATABASE_URL: RUNTIME_URL },
      [],
      "1"
    );

    expect(harness.calls).toEqual([]);
  });
});

describe("prepareWorkerDatabase", () => {
  const names = ["testdb_7_w1", "testdb_7_w2"];
  const vacuums = () =>
    pgFake.statements.filter((sql) => sql.startsWith("VACUUM"));

  it("clones the worker's database, points at it, then vacuums the tables due there", async () => {
    pgFake.dueTables = ["artifacts", '"Mixed Case"'];

    await prepareWorkerDatabase(
      {
        ...BASE_ENV,
        DATABASE_URL: RUNTIME_URL,
        MIGRATE_DATABASE_URL: MIGRATOR_URL,
      },
      names,
      "2"
    );

    expect(harness.calls).toEqual(["create testdb_7_w2 from testdb"]);
    expect(pgFake.connections).toEqual([
      "postgresql://migrator:pw@db.local:5433/testdb_7_w2",
    ]);
    expect(vacuums()).toEqual([
      'VACUUM (ANALYZE, PARALLEL 0) artifacts, "Mixed Case"',
    ]);
  });

  it("connects the vacuum with the environment it was handed, not process.env", async () => {
    vi.stubEnv("DATABASE_URL", DECOY_URL);
    vi.stubEnv("MIGRATE_DATABASE_URL", "");

    await prepareWorkerDatabase(
      { ...BASE_ENV, DATABASE_URL: RUNTIME_URL },
      names,
      "1"
    );

    expect(pgFake.connections).toEqual([
      "postgresql://runtime:pw@db.local:5433/testdb_7_w1?schema=public",
    ]);
  });

  it("issues no VACUUM when no table is due", async () => {
    await prepareWorkerDatabase(
      { ...BASE_ENV, DATABASE_URL: RUNTIME_URL },
      names,
      "1"
    );

    expect(harness.calls).toEqual(["create testdb_7_w1 from testdb"]);
    expect(pgFake.statements).toHaveLength(1);
    expect(vacuums()).toEqual([]);
  });

  it("refuses due tables the connection does not own instead of letting VACUUM skip them", async () => {
    pgFake.dueTables = ["artifacts", "comments"];
    pgFake.unownedTables = ["comments"];

    await expect(
      prepareWorkerDatabase(
        { ...BASE_ENV, DATABASE_URL: RUNTIME_URL },
        names,
        "1"
      )
    ).rejects.toThrow(UNOWNED_VACUUM_RE);
    expect(vacuums()).toEqual([]);
  });

  it("vacuums DATABASE_URL's own database for a one-worker run, which clones nothing", async () => {
    const env = { ...BASE_ENV, DATABASE_URL: RUNTIME_URL };
    pgFake.dueTables = ["artifacts"];

    await prepareWorkerDatabase(env, [], "1");

    expect(harness.calls).toEqual([]);
    expect(env.DATABASE_URL).toBe(RUNTIME_URL);
    expect(pgFake.connections).toEqual([RUNTIME_URL]);
    expect(vacuums()).toEqual(["VACUUM (ANALYZE, PARALLEL 0) artifacts"]);
  });

  it("vacuums nothing without a database, whose suites skip themselves", async () => {
    await prepareWorkerDatabase({ ...BASE_ENV }, [], "1");

    expect(pgFake.connections).toEqual([]);
  });
});
