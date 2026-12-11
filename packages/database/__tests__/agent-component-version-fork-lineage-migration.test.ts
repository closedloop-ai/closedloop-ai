import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  migrationDdl,
  parseForeignKeys,
  parseIndexes,
} from "./test-helpers/migration-index-ddl";

const MIGRATION = "20261117130000_add_agent_component_version_fork_lineage";
const ADD_COLUMNS_RE =
  /ALTER\s+TABLE\s+"agent_component_versions"\s+ADD\s+COLUMN\s+"authored_by_id"\s+UUID\s*,\s*ADD\s+COLUMN\s+"forked_from_version_id"\s+UUID\s*;/i;
const NOT_NULL_RE = /\bNOT\s+NULL\b/i;
const DROP_RE = /\bDROP\b/i;

const FK_INDEX_MIGRATIONS = [
  {
    migration:
      "20261117130100_agent_component_versions_forked_from_version_id_idx",
    index: "agent_component_versions_forked_from_version_id_idx",
    column: "forked_from_version_id",
  },
  {
    migration: "20261117130200_agent_component_versions_authored_by_id_idx",
    index: "agent_component_versions_authored_by_id_idx",
    column: "authored_by_id",
  },
] as const;

describe("agent_component_versions fork lineage migration", () => {
  it("adds both columns as nullable UUIDs in one ALTER", () => {
    const ddl = migrationDdl(MIGRATION);
    const statement = ADD_COLUMNS_RE.exec(ddl)?.[0];
    expect(statement).toBeDefined();
    expect(statement).not.toMatch(NOT_NULL_RE);
  });

  it("is additive: drops nothing", () => {
    expect(migrationDdl(MIGRATION)).not.toMatch(DROP_RE);
  });

  it("links the fork to its parent revision and the author to users, both SET NULL", () => {
    const byName = new Map(
      parseForeignKeys(MIGRATION).map((fk) => [fk.name, fk])
    );
    expect([...byName.keys()].sort()).toEqual([
      "agent_component_versions_authored_by_id_fkey",
      "agent_component_versions_forked_from_version_id_fkey",
    ]);

    const parent = byName.get(
      "agent_component_versions_forked_from_version_id_fkey"
    );
    expect(parent?.table).toBe("agent_component_versions");
    expect(parent?.columns).toBe('"forked_from_version_id"');
    expect(parent?.referencedTable).toBe("agent_component_versions");
    expect(parent?.referencedColumns).toBe('"id"');
    expect(parent?.actions).toContain("ON DELETE SET NULL");

    const author = byName.get("agent_component_versions_authored_by_id_fkey");
    expect(author?.table).toBe("agent_component_versions");
    expect(author?.columns).toBe('"authored_by_id"');
    expect(author?.referencedTable).toBe("users");
    expect(author?.referencedColumns).toBe('"id"');
    expect(author?.actions).toContain("ON DELETE SET NULL");
  });
});

describe.each(FK_INDEX_MIGRATIONS)(
  "$migration migration DDL",
  ({ migration, index, column }) => {
    it("builds exactly one index, concurrently and without IF NOT EXISTS", () => {
      expect(
        migrationDdl(migration).match(ANY_CREATE_INDEX_G) ?? []
      ).toHaveLength(1);
      const [parsed] = parseIndexes(migration);
      expect(parsed?.name).toBe(index);
      expect(parsed?.concurrently).toBe(true);
      expect(parsed?.ifNotExists).toBe(false);
    });

    it("leads with the FK column, unpartitioned, so the SET NULL lookup can seek it", () => {
      const [parsed] = parseIndexes(migration);
      expect(parsed?.table).toBe("agent_component_versions");
      expect(parsed?.keys).toEqual([column]);
      expect(parsed?.method).toBe("btree");
      expect(parsed?.predicate).toBeNull();
    });
  }
);
