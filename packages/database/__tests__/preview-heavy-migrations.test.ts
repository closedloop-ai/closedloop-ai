import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  containsConcurrentIndexBuild,
  isPreviewSkippableConcurrentIndexSql,
  migrationsToPrestampForPreview,
  PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS,
  PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS,
} from "../scripts/preview-heavy-migrations";
import { parsePlainIndexBuilds } from "../scripts/preview-plain-index";

const MIGRATIONS_DIR = join(import.meta.dirname, "..", "prisma", "migrations");

const SQL_LINE_COMMENT_G = /--[^\n]*/g;
const SQL_BLOCK_COMMENT_G = /\/\*[\s\S]*?\*\//g;
const DROP_OR_ALTER_INDEX_RE = /\b(?:drop|alter)\s+index\b/i;

const MIGRATION_SQL_BY_DIR: ReadonlyArray<readonly [string, string]> =
  readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry): readonly [string, string] | null => {
      const sqlPath = join(MIGRATIONS_DIR, entry.name, "migration.sql");
      return existsSync(sqlPath)
        ? [entry.name, readFileSync(sqlPath, "utf8")]
        : null;
    })
    .filter((pair): pair is readonly [string, string] => pair !== null);

describe("migrationsToPrestampForPreview", () => {
  it("returns the union of perf-skip and plain-build lists for a preview_ schema", () => {
    expect(migrationsToPrestampForPreview("preview_my_branch_abc123")).toEqual([
      ...PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS,
      ...PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS,
    ]);
  });

  it("returns only the perf-skip list for a FRESH preview_ schema", () => {
    expect(
      migrationsToPrestampForPreview("preview_my_branch_abc123", {
        freshSchema: true,
      })
    ).toEqual([...PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS]);
    expect(
      migrationsToPrestampForPreview("public", { freshSchema: true })
    ).toEqual([]);
  });

  it("prestamps the session PR read index on a fresh preview", () => {
    expect(
      migrationsToPrestampForPreview("preview_iss9278", { freshSchema: true })
    ).toContain("20260918175023_iss9278_pr_identity_read_index");
  });

  it("prestamps the Session Mesh reporting indexes on a fresh preview", () => {
    expect(
      migrationsToPrestampForPreview("preview_session_mesh", {
        freshSchema: true,
      })
    ).toContain("20260926150100_add_session_mesh_reporting_indexes");
  });

  it("prestamps the relationship-rank performance index on a fresh preview", () => {
    expect(
      migrationsToPrestampForPreview("preview_iss12650", {
        freshSchema: true,
      })
    ).toContain("20261021150200_iss12650_artifact_link_child_order_index");
  });

  it("prestamps both Inbox V2 owner indexes on a brand-new preview", () => {
    expect(
      migrationsToPrestampForPreview("preview_iss13954", { freshSchema: true })
    ).toEqual(
      expect.arrayContaining([
        "20261111230001_iss13954_artifacts_owner_status_index",
        "20261111230002_iss13954_artifacts_owner_project_index",
      ])
    );
  });

  it("prestamps the notification thread lookup index on a fresh preview", () => {
    expect(
      migrationsToPrestampForPreview("preview_iss13954_threads", {
        freshSchema: true,
      })
    ).toContain("20261111230003_iss13954_notifications_org_thread_index");
  });

  it("prestamps the notification comment cleanup index on a fresh preview", () => {
    expect(
      migrationsToPrestampForPreview("preview_iss13954_comments", {
        freshSchema: true,
      })
    ).toContain("20261111230004_iss13954_notifications_org_comment_index");
  });

  it("returns nothing for the public (non-preview) schema", () => {
    expect(migrationsToPrestampForPreview("public")).toEqual([]);
  });

  it("returns nothing for a null schema (default/prod deploy)", () => {
    expect(migrationsToPrestampForPreview(null)).toEqual([]);
  });

  it("does not treat a non-preview schema that merely contains 'preview' as preview", () => {
    expect(migrationsToPrestampForPreview("staging_preview_ish")).toEqual([]);
  });
});

describe("PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS", () => {
  it.each(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS)(
    "%s names an existing migration directory",
    (migrationName) => {
      expect(existsSync(join(MIGRATIONS_DIR, migrationName))).toBe(true);
    }
  );

  it("has no duplicate entries", () => {
    const unique = new Set(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS);
    expect(unique.size).toBe(
      PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS.length
    );
  });
});

describe("isPreviewSkippableConcurrentIndexSql", () => {
  it("flags a pure non-unique CREATE INDEX CONCURRENTLY body", () => {
    const sql = `-- CreateIndex
CREATE INDEX CONCURRENTLY "foo_bar_idx" ON "foo"("bar");`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(true);
  });

  it("flags a multi-statement bare non-unique CONCURRENTLY body with IF NOT EXISTS", () => {
    const sql = `CREATE INDEX CONCURRENTLY IF NOT EXISTS "a_idx" ON "t"("a");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "b_idx" ON "t"("b");`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(true);
  });

  it("does NOT flag a CREATE UNIQUE INDEX CONCURRENTLY (correctness constraint)", () => {
    const sql = `CREATE INDEX CONCURRENTLY "s_gin_idx" ON "s" USING GIN ("tsv");
CREATE UNIQUE INDEX CONCURRENTLY "s_org_type_id_key" ON "s"("org","type","id");`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(false);
  });

  it("does NOT flag a migration that also changes schema shape", () => {
    const sql = `CREATE TABLE "s" ("id" TEXT);
CREATE INDEX CONCURRENTLY "s_id_idx" ON "s"("id");`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(false);
  });

  it("does NOT flag a migration that DROPs an index alongside CREATE INDEX CONCURRENTLY", () => {
    const sql = `CREATE INDEX CONCURRENTLY "t_new_idx" ON "t"("a");
DROP INDEX "t_old_idx";`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(false);
  });

  it("does NOT flag an ALTER INDEX alongside CREATE INDEX CONCURRENTLY", () => {
    const sql = `CREATE INDEX CONCURRENTLY "t_new_idx" ON "t"("a");
ALTER INDEX "t_old_idx" RENAME TO "t_renamed_idx";`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(false);
  });

  it("does NOT flag a DROP INDEX migration that only MENTIONS CONCURRENTLY in comments", () => {
    const sql = `-- This is deliberately a plain DROP, not CREATE INDEX CONCURRENTLY,
-- because DROP INDEX CONCURRENTLY defeats Prisma's statement splitter.
DROP INDEX IF EXISTS "t_org_idx";`;
    expect(isPreviewSkippableConcurrentIndexSql(sql)).toBe(false);
  });

  it("does NOT flag a plain (non-concurrent) CREATE INDEX", () => {
    expect(
      isPreviewSkippableConcurrentIndexSql(
        `CREATE INDEX "t_a_idx" ON "t"("a");`
      )
    ).toBe(false);
  });
});

describe("PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS", () => {
  it.each(PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS)(
    "%s names an existing migration directory",
    (migrationName) => {
      expect(existsSync(join(MIGRATIONS_DIR, migrationName))).toBe(true);
    }
  );

  it("has no duplicate entries", () => {
    const unique = new Set(PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS);
    expect(unique.size).toBe(
      PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS.length
    );
  });

  it("does not overlap the perf-skip list (a migration is one category or the other)", () => {
    const perf = new Set<string>(PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS);
    for (const name of PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS) {
      expect(perf.has(name)).toBe(false);
    }
  });
});

describe("containsConcurrentIndexBuild", () => {
  it("flags a non-unique CREATE INDEX CONCURRENTLY", () => {
    expect(
      containsConcurrentIndexBuild(`CREATE INDEX CONCURRENTLY "x" ON "t"("a");`)
    ).toBe(true);
  });

  it("flags a CREATE UNIQUE INDEX CONCURRENTLY (the shape the perf classifier excludes)", () => {
    expect(
      containsConcurrentIndexBuild(
        `CREATE UNIQUE INDEX CONCURRENTLY "x_key" ON "t"("a","b");`
      )
    ).toBe(true);
  });

  it("flags the FEA-3857 mixed unique+perf bundle", () => {
    const sql = `CREATE INDEX CONCURRENTLY IF NOT EXISTS "s_gin" ON "s" USING GIN ("tsv");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "s_key" ON "s"("o","t","e");`;
    expect(containsConcurrentIndexBuild(sql)).toBe(true);
  });

  it("does NOT flag a CONCURRENTLY mention that only appears in a comment", () => {
    const sql = `-- deliberately a plain DROP, not CREATE INDEX CONCURRENTLY
DROP INDEX IF EXISTS "t_idx";`;
    expect(containsConcurrentIndexBuild(sql)).toBe(false);
  });

  it("does NOT flag a plain (non-concurrent) CREATE INDEX", () => {
    expect(
      containsConcurrentIndexBuild(`CREATE INDEX "t_a_idx" ON "t"("a");`)
    ).toBe(false);
  });
});

describe("preview CONCURRENTLY universe drift guard (ISS-4437)", () => {
  const concurrentIndexMigrations = MIGRATION_SQL_BY_DIR.filter(([, sql]) =>
    containsConcurrentIndexBuild(sql)
  );

  it("scans a non-empty set of CONCURRENTLY-index migrations (sanity: the scan ran)", () => {
    expect(concurrentIndexMigrations.length).toBeGreaterThan(0);
  });

  it.each(concurrentIndexMigrations)(
    "%s is perf-skipped or plain-built on preview (no opt-out escape)",
    (name) => {
      const perfSkipped = PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS.some(
        (m) => m === name
      );
      const plainBuilt = PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS.some(
        (m) => m === name
      );
      expect(perfSkipped || plainBuilt).toBe(true);
    }
  );

  it("classifies the FEA-3857 mixed bundle as plain-build (not perf-skip)", () => {
    const fea3857: string =
      "20260723030001_fea3857_search_document_concurrent_indexes";
    expect(
      PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS.some((m) => m === fea3857)
    ).toBe(true);
    expect(
      PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS.some((m) => m === fea3857)
    ).toBe(false);
  });
});

describe("preview CONCURRENTLY skip-list drift guard", () => {
  const skippableByShape = MIGRATION_SQL_BY_DIR.filter(([, sql]) =>
    isPreviewSkippableConcurrentIndexSql(sql)
  );

  it("scans a non-empty migration history (sanity: the scan actually ran)", () => {
    expect(skippableByShape.length).toBeGreaterThan(0);
  });

  it.each(skippableByShape)(
    "%s (pure non-unique CREATE INDEX CONCURRENTLY) is pre-stamped on preview",
    (name) => {
      const listed = PREVIEW_SKIPPABLE_CONCURRENT_INDEX_MIGRATIONS.some(
        (m) => m === name
      );
      expect(listed).toBe(true);
    }
  );
});

describe("preview plain-build index lifecycle guard (ISS-4437)", () => {
  const cases = PREVIEW_PLAIN_BUILD_CONCURRENT_INDEX_MIGRATIONS.flatMap(
    (migrationName) => {
      const sql =
        MIGRATION_SQL_BY_DIR.find(([name]) => name === migrationName)?.[1] ??
        "";
      return parsePlainIndexBuilds(sql).map((build) => ({
        migrationName,
        indexName: build.name,
      }));
    }
  );

  it("has plain-build index names to guard (sanity)", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it.each(cases)(
    "$migrationName index $indexName is not DROP/ALTERed by any later migration",
    ({ migrationName, indexName }) => {
      const offenders = MIGRATION_SQL_BY_DIR.filter(
        ([name]) => name > migrationName
      )
        .filter(([, sql]) => {
          const code = sql
            .replace(SQL_BLOCK_COMMENT_G, " ")
            .replace(SQL_LINE_COMMENT_G, " ");
          return DROP_OR_ALTER_INDEX_RE.test(code) && code.includes(indexName);
        })
        .map(([name]) => name);
      expect(offenders).toEqual([]);
    }
  );
});
