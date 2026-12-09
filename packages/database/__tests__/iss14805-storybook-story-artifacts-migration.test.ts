import { describe, expect, it } from "vitest";
import {
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseForeignKeys,
  scanCreateIndexStatements,
} from "./test-helpers/migration-index-ddl";

const MIGRATION = "20261126040000_iss14805_storybook_story_artifacts";

function statements(): string[] {
  return migrationDdl(MIGRATION)
    .split(";")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

describe("ISS-14805 storybook story artifacts migration", () => {
  it("adds STORYBOOK_STORY to ArtifactType", () => {
    expect(statements()).toContain(
      `ALTER TYPE "ArtifactType" ADD VALUE 'STORYBOOK_STORY'`
    );
  });

  it("keys one story artifact per organization, story id and locator", () => {
    const indexes = scanCreateIndexStatements(MIGRATION);
    expect(indexes).toEqual([
      expect.objectContaining({
        table: "storybook_story_detail",
        keys: ["organization_id", "story_id", "locator_key"],
        unique: true,
        predicate: null,
        concurrently: false,
      }),
    ]);
    for (const index of indexes) {
      expect(index.name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    }
  });

  it("deletes the detail with its artifact", () => {
    expect(parseForeignKeys(MIGRATION)).toEqual([
      expect.objectContaining({
        table: "storybook_story_detail",
        columns: '"artifact_id"',
        referencedTable: "artifacts",
        referencedColumns: '"id"',
        actions: "ON DELETE CASCADE ON UPDATE CASCADE",
      }),
    ]);
  });

  it("requires the story id and locator and leaves both references nullable", () => {
    const table = statements().find((statement) =>
      statement.startsWith('CREATE TABLE "storybook_story_detail"')
    );
    const columns = table?.split("\n").map((line) => line.trim());
    expect(columns).toEqual(
      expect.arrayContaining([
        '"story_id" VARCHAR(255) NOT NULL,',
        '"locator_key" TEXT NOT NULL,',
        '"branch_name" TEXT,',
        '"deployment_url" TEXT,',
      ])
    );
  });
});
