import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeMigrationSql,
  migrationChecksum,
  readMigrationSql,
} from "../scripts/db-utils";
import {
  migrationsToPrestampForPreview,
  PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS,
} from "../scripts/preview-heavy-migrations";
import {
  type PrestampClient,
  prestampSkippableMigrationsViaSql,
  TABLES_WITHOUT_MIGRATION_HISTORY_SQL,
} from "../scripts/preview-prestamp";

const PREVIEW_SCHEMA = "preview_my_branch_abc12345";
const SKIPPABLE = migrationsToPrestampForPreview(PREVIEW_SCHEMA);
const PLAIN_BUILD = new Set<string>(
  PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS
);
const REFUSING_ON_ERROR_RE = /refusing to proceed/i;
const PUBLIC_MIGRATIONS_TABLE_RE = /public\."_prisma_migrations"/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const STAMPED_RE = /Pre-stamped .* as applied on/;
const ALREADY_APPLIED_RE =
  /already applied on .* \(lock-free preview skip already in effect\)/;
const COULD_NOT_READ_RE = /could not read/i;
const DECLINED_TO_PRESTAMP_RE = /declining to pre-stamp/i;
const UNUSABLE_PROBE_ROW_RE =
  /Migration-history probe for preview_my_branch_abc12345 returned an unusable row/;
const PERF_ONLY_MIGRATION = SKIPPABLE.find((name) => !PLAIN_BUILD.has(name));
const LATIN1_MIGRATION_BYTES = Buffer.from(
  '-- índice\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "i" ON "T" ("c");\n',
  "latin1"
);

function makeClient(
  overrides: Partial<PrestampClient> & {
    queryImpl?: (text: string, values?: unknown[]) => Promise<unknown>;
    unbaselined?: boolean;
    probeImpl?: (values?: unknown[]) => Promise<unknown>;
  } = {}
) {
  const calls: { text: string; values?: unknown[] }[] = [];
  const client: PrestampClient = {
    connect: overrides.connect ?? vi.fn(() => Promise.resolve()),
    end: overrides.end ?? vi.fn(() => Promise.resolve()),
    query: vi.fn((text: string, values?: unknown[]) => {
      calls.push({ text, values });
      const isProbe = text === TABLES_WITHOUT_MIGRATION_HISTORY_SQL;
      if (isProbe && overrides.probeImpl) {
        return overrides.probeImpl(values);
      }
      if (overrides.queryImpl) {
        return overrides.queryImpl(text, values);
      }
      if (isProbe) {
        return Promise.resolve({
          rows: [{ unbaselined: overrides.unbaselined ?? false }],
        });
      }
      return Promise.resolve({ rowCount: 1 });
    }),
  };
  return { client, calls };
}

function writeStatements<T extends { text: string }>(calls: T[]): T[] {
  return calls.filter(
    (call) => call.text !== TABLES_WITHOUT_MIGRATION_HISTORY_SQL
  );
}

function makeLogger() {
  return { log: vi.fn(), warn: vi.fn() };
}

function fakeMigrationSql(migrationName: string): string {
  return `-- ${migrationName}\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "idx_${migrationName}" ON "T" ("c");\n`;
}

function loggedMessages(logger: { log: { mock: { calls: unknown[][] } } }) {
  return logger.log.mock.calls.map((call) => String(call[0]));
}

describe("prestampSkippableMigrationsViaSql", () => {
  it("does nothing (no client created) for a non-preview schema", async () => {
    const createClient = vi.fn();
    await prestampSkippableMigrationsViaSql("postgres://x", "public", {
      createClient,
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("does nothing for a null schema", async () => {
    const createClient = vi.fn();
    await prestampSkippableMigrationsViaSql("postgres://x", null, {
      createClient,
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("on a preview schema: creates _prisma_migrations then stamps each migration with its derived checksum", async () => {
    const { client, calls } = makeClient();
    const logger = makeLogger();
    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
    });

    expect(client.connect).toHaveBeenCalledTimes(1);
    expect(client.end).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2 + SKIPPABLE.length);
    expect(calls[0].text).toBe(TABLES_WITHOUT_MIGRATION_HISTORY_SQL);
    expect(calls[0].values).toEqual([PREVIEW_SCHEMA]);
    const writes = writeStatements(calls);
    expect(writes).toHaveLength(1 + SKIPPABLE.length);
    expect(writes[0].text).toContain("CREATE TABLE IF NOT EXISTS");
    expect(writes[0].text).toContain(
      `"${PREVIEW_SCHEMA}"."_prisma_migrations"`
    );
    for (const [i, migrationName] of SKIPPABLE.entries()) {
      const insert = writes[i + 1];
      expect(insert.text).toContain("INSERT INTO");
      expect(insert.values).toEqual([
        migrationName,
        migrationChecksum(fakeMigrationSql(migrationName)),
      ]);
    }
    expect(loggedMessages(logger)).toHaveLength(SKIPPABLE.length);
    for (const message of loggedMessages(logger)) {
      expect(message).toMatch(STAMPED_RE);
    }
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("logs (does NOT warn) on the steady-state redeploy where the row is already present in the preview schema", async () => {
    const { client } = makeClient({
      queryImpl: (text) =>
        Promise.resolve(
          text === TABLES_WITHOUT_MIGRATION_HISTORY_SQL
            ? { rows: [{ unbaselined: false }] }
            : { rowCount: 0 }
        ),
    });
    const logger = makeLogger();
    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
    });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(loggedMessages(logger)).toHaveLength(SKIPPABLE.length);
    for (const message of loggedMessages(logger)) {
      expect(message).toMatch(ALREADY_APPLIED_RE);
    }
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("stamps a brand-new migration with NO applied row anywhere in public (ISS-4600)", async () => {
    const { client, calls } = makeClient();
    const logger = makeLogger();

    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
    });

    expect(logger.log).toHaveBeenCalledTimes(SKIPPABLE.length);
    expect(logger.warn).not.toHaveBeenCalled();
    for (const call of calls) {
      expect(call.text).not.toMatch(PUBLIC_MIGRATIONS_TABLE_RE);
    }
    const inserts = calls.filter((c) => c.text.includes("INSERT INTO"));
    expect(inserts).toHaveLength(SKIPPABLE.length);
    for (const insert of inserts) {
      expect(insert.values?.[1]).toMatch(SHA256_HEX_RE);
    }
    for (const migrationName of PLAIN_BUILD) {
      expect(inserts.some((i) => i.values?.[0] === migrationName)).toBe(true);
    }
  });

  it("FAIL-OPEN: an unreadable PERF-ONLY migration warns and still stamps the rest", async () => {
    expect(PERF_ONLY_MIGRATION).toBeDefined();
    const { client, calls } = makeClient();
    const logger = makeLogger();

    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: (name) => {
        if (name === PERF_ONLY_MIGRATION) {
          throw new Error("ENOENT: migration.sql missing");
        }
        return fakeMigrationSql(name);
      },
      logger,
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(String(logger.warn.mock.calls[0][0])).toMatch(COULD_NOT_READ_RE);
    const inserts = calls.filter((c) => c.text.includes("INSERT INTO"));
    expect(inserts).toHaveLength(SKIPPABLE.length - 1);
    for (const migrationName of PLAIN_BUILD) {
      expect(inserts.some((i) => i.values?.[0] === migrationName)).toBe(true);
    }
  });

  it("FAIL-CLOSED: an unreadable PLAIN-BUILD migration refuses to proceed", async () => {
    const { client } = makeClient();
    const logger = makeLogger();

    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        readMigrationSql: (name) => {
          if (PLAIN_BUILD.has(name)) {
            throw new Error("ENOENT: migration.sql missing");
          }
          return fakeMigrationSql(name);
        },
        logger,
      })
    ).rejects.toThrow(REFUSING_ON_ERROR_RE);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("derives Prisma's canonical checksum: sha256 of the migration file (ISS-4600)", () => {
    const migrationSql =
      '-- Perf-only index, PRD-547 shape.\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "Widget_name_idx" ON "Widget" ("name");\n';
    expect(migrationChecksum(migrationSql)).toBe(
      "b1cd125bfe09a8baf14ccb29adef0cbea307212c517cff7a49ffcd5c8ee5d22f"
    );
  });

  it("on a FRESH preview schema: stamps only the perf-skip entries, never a plain-build one", async () => {
    const { client, calls } = makeClient();
    const logger = makeLogger();
    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
      freshSchema: true,
    });

    const stamped = writeStatements(calls)
      .slice(1)
      .map((call) => String(call.values?.[0]));
    const perfOnly = migrationsToPrestampForPreview(PREVIEW_SCHEMA, {
      freshSchema: true,
    });
    expect(stamped).toEqual([...perfOnly]);
    expect(stamped.length).toBeGreaterThan(0);
    for (const name of stamped) {
      expect(PLAIN_BUILD.has(name), name).toBe(false);
    }
    expect(SKIPPABLE.length - perfOnly.length).toBe(PLAIN_BUILD.size);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("on a FRESH preview schema a query error is fail-OPEN (no plain-build entry in scope)", async () => {
    const { client } = makeClient({
      queryImpl: () => Promise.reject(new Error("connection reset")),
    });
    const logger = makeLogger();
    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        readMigrationSql: fakeMigrationSql,
        logger,
        freshSchema: true,
      })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  it("THROWS (fail-closed) on a connection/query error while a plain-build entry is in scope", async () => {
    const { client } = makeClient({
      queryImpl: () => Promise.reject(new Error("connection reset")),
    });
    const logger = makeLogger();
    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        logger,
      })
    ).rejects.toThrow(REFUSING_ON_ERROR_RE);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("is fail-closed: a synchronous client-factory throw propagates", async () => {
    const logger = makeLogger();
    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => {
          throw new Error("bad url");
        },
        logger,
      })
    ).rejects.toThrow(REFUSING_ON_ERROR_RE);
  });

  it("declines to stamp a preview schema holding tables but NO migration history (ISS-6466)", async () => {
    const { client, calls } = makeClient({ unbaselined: true });
    const logger = makeLogger();

    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].text).toBe(TABLES_WITHOUT_MIGRATION_HISTORY_SQL);
    expect(calls[0].values).toEqual([PREVIEW_SCHEMA]);
    expect(writeStatements(calls)).toEqual([]);
    expect(logger.log).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining(PREVIEW_SCHEMA)
    );
    expect(String(logger.warn.mock.calls[0][0])).toMatch(
      DECLINED_TO_PRESTAMP_RE
    );
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("does not probe at all on a FRESH schema, which is empty by construction (ISS-6466)", async () => {
    const { client, calls } = makeClient({ unbaselined: true });
    const logger = makeLogger();

    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
      freshSchema: true,
    });

    expect(
      calls.some((call) => call.text === TABLES_WITHOUT_MIGRATION_HISTORY_SQL)
    ).toBe(false);
    expect(calls[0].text).toContain("CREATE TABLE IF NOT EXISTS");
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("still stamps when the same fixture reports an already-baselined schema (ISS-6466)", async () => {
    const { client, calls } = makeClient({ unbaselined: false });
    const logger = makeLogger();

    await prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
      createClient: () => client,
      readMigrationSql: fakeMigrationSql,
      logger,
    });

    expect(writeStatements(calls)).toHaveLength(1 + SKIPPABLE.length);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("is fail-closed on a malformed probe answer rather than guessing (ISS-6466)", async () => {
    const { client, calls } = makeClient({
      probeImpl: () => Promise.resolve({ rows: [{}] }),
    });
    const logger = makeLogger();

    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        readMigrationSql: fakeMigrationSql,
        logger,
      })
    ).rejects.toThrow(REFUSING_ON_ERROR_RE);
    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () =>
          makeClient({ probeImpl: () => Promise.resolve({}) }).client,
        readMigrationSql: fakeMigrationSql,
        logger,
      })
    ).rejects.toThrow(UNUSABLE_PROBE_ROW_RE);
    expect(writeStatements(calls)).toEqual([]);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("is fail-closed: a query error propagates (connection still closed)", async () => {
    const { client } = makeClient({
      queryImpl: () => Promise.reject(new Error("boom")),
    });
    const logger = makeLogger();
    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        logger,
      })
    ).rejects.toThrow(REFUSING_ON_ERROR_RE);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("is fail-closed: a connect error propagates (no queries issued)", async () => {
    const client: PrestampClient = {
      connect: vi.fn(() => Promise.reject(new Error("no connect"))),
      query: vi.fn(() => Promise.resolve({ rowCount: 0 })),
      end: vi.fn(() => Promise.resolve()),
    };
    const logger = makeLogger();
    await expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        logger,
      })
    ).rejects.toThrow(REFUSING_ON_ERROR_RE);
    expect(client.query).not.toHaveBeenCalled();
  });
});

describe("decodeMigrationSql: malformed migration.sql (ISS-4600 review)", () => {
  it("throws instead of substituting U+FFFD like readFileSync(…, 'utf8') does", () => {
    expect(LATIN1_MIGRATION_BYTES.toString("utf8")).toContain("�");
    expect(() => decodeMigrationSql(LATIN1_MIGRATION_BYTES)).toThrow();
  });

  it("is byte-exact on valid UTF-8, keeping a BOM as a real character", () => {
    const withBom = Buffer.from("﻿-- ok\n", "utf8");
    expect(decodeMigrationSql(withBom)).toBe("﻿-- ok\n");
  });

  it("routes a corrupt PLAIN-BUILD migration to the existing fail-CLOSED path", () => {
    const { client, calls } = makeClient();
    const logger = makeLogger();

    return expect(
      prestampSkippableMigrationsViaSql("postgres://x", PREVIEW_SCHEMA, {
        createClient: () => client,
        readMigrationSql: (name) =>
          PLAIN_BUILD.has(name)
            ? decodeMigrationSql(LATIN1_MIGRATION_BYTES)
            : fakeMigrationSql(name),
        logger,
      })
    )
      .rejects.toThrow(REFUSING_ON_ERROR_RE)
      .then(() => {
        const inserts = calls.filter((c) => c.text.includes("INSERT INTO"));
        expect(
          inserts.some((i) => PLAIN_BUILD.has(String(i.values?.[0])))
        ).toBe(false);
      });
  });
});

describe("readMigrationSql (production read+decode, ISS-5788)", () => {
  const MIGRATION_NAME = "20260101000000_iss5788_fixture";
  let fakeCwd: string;

  beforeEach(() => {
    fakeCwd = mkdtempSync(join(tmpdir(), "iss5788-migrations-"));
    vi.spyOn(process, "cwd").mockReturnValue(fakeCwd);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(fakeCwd, { recursive: true, force: true });
  });

  function writeMigrationFile(
    migrationName: string,
    bytes: Uint8Array
  ): string {
    const migrationDir = join(fakeCwd, "prisma", "migrations", migrationName);
    mkdirSync(migrationDir, { recursive: true });
    const migrationSqlPath = join(migrationDir, "migration.sql");
    writeFileSync(migrationSqlPath, bytes);
    return migrationSqlPath;
  }

  it("resolves prisma/migrations/<name>/migration.sql off process.cwd() and returns its bytes verbatim", () => {
    const migrationSql = '﻿-- ok\nCREATE INDEX "i" ON "T" ("c");\n';
    writeMigrationFile(MIGRATION_NAME, Buffer.from(migrationSql, "utf8"));

    expect(readMigrationSql(MIGRATION_NAME)).toBe(migrationSql);
  });

  it("THROWS on a malformed (Latin-1) migration.sql, naming the resolved path", () => {
    const migrationSqlPath = writeMigrationFile(
      MIGRATION_NAME,
      LATIN1_MIGRATION_BYTES
    );

    expect(() => readMigrationSql(MIGRATION_NAME)).toThrow(migrationSqlPath);
  });

  it("names the resolved path when migration.sql is missing entirely", () => {
    expect(() => readMigrationSql(MIGRATION_NAME)).toThrow(
      join(fakeCwd, "prisma", "migrations", MIGRATION_NAME, "migration.sql")
    );
  });
});
