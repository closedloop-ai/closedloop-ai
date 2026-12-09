import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const statements = readFileSync(
  new URL(
    "../prisma/migrations/20261030183000_iss13470_doc_sync_requests/migration.sql",
    import.meta.url
  ),
  "utf8"
).split(";");

function statementIndex(marker: string): number {
  return statements.findIndex((sql) => sql.includes(marker));
}

function statement(marker: string): string | undefined {
  return statements[statementIndex(marker)];
}

describe("ISS-13470 doc_sync_requests migration (PLN-2245 T-1.1)", () => {
  it("creates the request kind enum with all four kinds", () => {
    expect(statement('CREATE TYPE "DocSyncRequestKind"')).toContain(
      "AS ENUM ('PUBLISH_LATEST', 'COMMENT_MARKS', 'DELETE_DOCUMENT', 'REVOKE')"
    );
  });

  it("keys one request per (kind, subject)", () => {
    expect(
      statement(
        'CREATE UNIQUE INDEX IF NOT EXISTS "doc_sync_requests_kind_subject_key_key"'
      )
    ).toContain('ON "doc_sync_requests"("kind", "subject_key")');
  });

  it("cascades the requests off their organization and artifact", () => {
    for (const constraint of [
      "doc_sync_requests_organization_id_fkey",
      "doc_sync_requests_artifact_id_fkey",
    ]) {
      expect(statement(`ADD CONSTRAINT "${constraint}"`)).toContain(
        "ON DELETE CASCADE"
      );
    }
  });

  it("builds every index before the row copy", () => {
    const copy = statementIndex('INSERT INTO "doc_sync_requests"');
    for (const index of [
      "doc_sync_requests_kind_subject_key_key",
      "doc_sync_requests_artifact_id_idx",
      "doc_sync_requests_next_attempt_at_idx",
    ]) {
      const created = statementIndex(`"${index}" ON`);
      expect(created).toBeGreaterThan(-1);
      expect(created).toBeLessThan(copy);
    }
  });

  it("locks the old queue against writes before copying it", () => {
    const lock = statementIndex(
      'LOCK TABLE "comment_reanchor_requests" IN SHARE MODE'
    );
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(
      statementIndex('FROM "comment_reanchor_requests"')
    );
  });

  it("drops the old queue only after copying it", () => {
    const copy = statementIndex('FROM "comment_reanchor_requests"');
    const drop = statementIndex('DROP TABLE "comment_reanchor_requests"');
    expect(copy).toBeGreaterThan(-1);
    expect(drop).toBeGreaterThan(copy);
  });
});
