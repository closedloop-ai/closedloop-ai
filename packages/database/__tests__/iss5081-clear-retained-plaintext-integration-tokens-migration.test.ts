import { describe, expect, it } from "vitest";
import { migrationDdl } from "./test-helpers/migration-index-ddl";

const MIGRATION =
  "20260916120000_iss5081_clear_retained_plaintext_integration_tokens";

const WHITESPACE_G = /\s+/g;
const ROW_DESTRUCTION_RE = /\b(DELETE|TRUNCATE|INSERT)\b/i;
const SCHEMA_CHANGE_RE =
  /\b(ALTER\s+TABLE|CREATE\s+TABLE|DROP\s+TABLE|DROP\s+COLUMN)\b/i;

function statements(): string[] {
  return migrationDdl(MIGRATION)
    .split(";")
    .map((statement) => statement.replace(WHITESPACE_G, " ").trim())
    .filter((statement) => statement.length > 0);
}

describe("ISS-5081 retained-plaintext clearing migration", () => {
  it("clears each token column only where that column's own usable ciphertext exists", () => {
    expect(statements()).toEqual([
      'UPDATE "google_integrations" SET "access_token" = NULL WHERE "access_token" IS NOT NULL AND "access_token_encrypted" IS NOT NULL AND "access_token_encrypted" <> \'\'',
      'UPDATE "google_integrations" SET "refresh_token" = NULL WHERE "refresh_token" IS NOT NULL AND "refresh_token_encrypted" IS NOT NULL AND "refresh_token_encrypted" <> \'\'',
      'UPDATE "linear_integrations" SET "access_token" = NULL WHERE "access_token" IS NOT NULL AND "access_token_encrypted" IS NOT NULL AND "access_token_encrypted" <> \'\'',
      'UPDATE "linear_integrations" SET "refresh_token" = NULL WHERE "refresh_token" IS NOT NULL AND "refresh_token_encrypted" IS NOT NULL AND "refresh_token_encrypted" <> \'\'',
    ]);
  });

  it("changes no schema and destroys no row", () => {
    const ddl = migrationDdl(MIGRATION);

    expect(ddl).not.toMatch(SCHEMA_CHANGE_RE);
    expect(ddl).not.toMatch(ROW_DESTRUCTION_RE);
  });
});
