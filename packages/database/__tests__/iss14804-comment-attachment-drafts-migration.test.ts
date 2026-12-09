import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  indexNamed,
  migrationDdl,
  parseForeignKeys,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const DRAFTS = "20261129120000_iss14804_comment_attachment_drafts";
const WHITESPACE_G = /\s+/g;

function statements(): string[] {
  return migrationDdl(DRAFTS)
    .split(";")
    .map((statement) => statement.replaceAll(WHITESPACE_G, " ").trim())
    .filter(Boolean);
}

describe("ISS-14804 comment attachment drafts migration", () => {
  it("lets a row have no comment, adds both draft columns nullable and inline with a default", () => {
    expect(statements()).toContain(
      'ALTER TABLE "comment_attachments" ADD COLUMN IF NOT EXISTS "artifact_id" UUID, ADD COLUMN IF NOT EXISTS "draft_owner_id" UUID, ADD COLUMN IF NOT EXISTS "inline" BOOLEAN NOT NULL DEFAULT false, ALTER COLUMN "comment_id" DROP NOT NULL'
    );
  });

  it("requires a row with no comment to name its artifact", () => {
    expect(statements()).toContain(
      'ALTER TABLE "comment_attachments" ADD CONSTRAINT "comment_attachments_draft_artifact_check" CHECK ("comment_id" IS NOT NULL OR "artifact_id" IS NOT NULL)'
    );
  });

  it("deletes a draft with its artifact and keeps it when its owner goes", () => {
    expect(parseForeignKeys(DRAFTS)).toEqual([
      {
        table: "comment_attachments",
        name: "comment_attachments_artifact_id_fkey",
        columns: '"artifact_id"',
        referencedTable: "artifacts",
        referencedColumns: '"id"',
        actions: "ON DELETE CASCADE ON UPDATE CASCADE",
      },
      {
        table: "comment_attachments",
        name: "comment_attachments_draft_owner_id_fkey",
        columns: '"draft_owner_id"',
        referencedTable: "users",
        referencedColumns: '"id"',
        actions: "ON DELETE SET NULL ON UPDATE CASCADE",
      },
    ]);
  });

  it("builds no index in the transaction that alters the table", () => {
    expect(migrationDdl(DRAFTS).match(ANY_CREATE_INDEX_G)).toBeNull();
  });

  it.each([
    [
      "20261129120100_iss14804_comment_attachments_artifact_id_idx",
      "comment_attachments_artifact_id_idx",
      ["artifact_id"],
      null,
    ],
    [
      "20261129120200_iss14804_comment_attachments_draft_owner_id_idx",
      "comment_attachments_draft_owner_id_idx",
      ["draft_owner_id"],
      null,
    ],
    [
      "20261129120300_iss14804_comment_attachments_draft_created_at_idx",
      "comment_attachments_draft_created_at_idx",
      ["created_at"],
      '"comment_id" IS NULL',
    ],
  ])("%s builds %s concurrently, alone", (migration, name, keys, predicate) => {
    const index = indexNamed(migration, name);
    expect(index).toMatchObject({
      table: "comment_attachments",
      method: "btree",
      keys,
      predicate,
      concurrently: true,
      ifNotExists: false,
    });
    expect(migrationDdl(migration).match(ANY_CREATE_INDEX_G)).toHaveLength(1);
    expect(
      migrationDdl(migration).match(TRANSACTION_WRAP_TRIGGER_G)
    ).toBeNull();
  });
});
