import { describe, expect, it } from "vitest";
import {
  ANY_CREATE_INDEX_G,
  indexNamed,
  MAX_IDENTIFIER_LENGTH,
  migrationDdl,
  parseIndexes,
  TRANSACTION_WRAP_TRIGGER_G,
} from "./test-helpers/migration-index-ddl";

const MIGRATION_NAME =
  "20260820150000_iss7211_custom_field_value_facet_indexes";

const ddl = () => migrationDdl(MIGRATION_NAME);
const allIndexes = () => parseIndexes(MIGRATION_NAME);
const namedIndex = (name: string) => indexNamed(MIGRATION_NAME, name);

const BTREE_FACET_INDEXES = [
  {
    name: "custom_field_values_custom_field_id_entity_type_text_value_idx",
    column: "text_value",
  },
  {
    name: "custom_field_values_custom_field_id_entity_type_number_valu_idx",
    column: "number_value",
  },
  {
    name: "custom_field_values_custom_field_id_entity_type_date_value_idx",
    column: "date_value",
  },
  {
    name: "custom_field_values_custom_field_id_entity_type_enum_value__idx",
    column: "enum_value_id",
  },
] as const;

const GIN_FACET_INDEXES = [
  {
    name: "custom_field_values_multi_enum_value_ids_idx",
    column: "multi_enum_value_ids",
  },
  {
    name: "custom_field_values_people_value_ids_idx",
    column: "people_value_ids",
  },
] as const;

describe(`${MIGRATION_NAME} migration DDL`, () => {
  it("creates exactly the six facet indexes and nothing else", () => {
    expect(ddl().match(ANY_CREATE_INDEX_G) ?? []).toHaveLength(6);
    expect(allIndexes()).toHaveLength(6);
  });

  it.each(BTREE_FACET_INDEXES)(
    "scopes the $column facet to one field with a btree prefix",
    ({ name, column }) => {
      const index = namedIndex(name);
      expect(index.table).toBe("custom_field_values");
      expect(index.method).toBe("btree");
      expect(index.keys).toEqual(["custom_field_id", "entity_type", column]);
    }
  );

  it.each(GIN_FACET_INDEXES)(
    "indexes $column with GIN so array overlap can be answered",
    ({ name, column }) => {
      const index = namedIndex(name);
      expect(index.table).toBe("custom_field_values");
      expect(index.method).toBe("gin");
      expect(index.keys).toEqual([column]);
    }
  );

  it("builds every index CONCURRENTLY, and fails closed on a retry", () => {
    const indexes = allIndexes();
    expect(indexes).not.toHaveLength(0);
    for (const index of indexes) {
      expect(index.concurrently).toBe(true);
      expect(index.ifNotExists).toBe(false);
    }
  });

  it("stays free of the constructs that force Prisma's whole-file transaction wrap", () => {
    expect(ddl().match(TRANSACTION_WRAP_TRIGGER_G)).toBeNull();
  });

  it("keeps every index name inside Postgres' identifier limit", () => {
    for (const index of allIndexes()) {
      expect(index.name.length).toBeLessThanOrEqual(MAX_IDENTIFIER_LENGTH);
    }
  });
});
