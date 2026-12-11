import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";

type InexpressibleIndex = {
  readonly name: string;
  readonly table: string;
  readonly migration: string;
  readonly keyFragments: readonly string[];
  readonly predicate: string;
  readonly unique: boolean;
};

const INEXPRESSIBLE_INDEXES: readonly InexpressibleIndex[] = [
  {
    name: "agent_session_token_events_first_source_record_id_idx",
    table: "agent_session_token_events",
    migration:
      "20261112210558_iss14053_token_events_first_source_record_id_idx",
    keyFragments: [
      "USING hash",
      "(((source_identity -> 'sourceRecordIds'::text) ->> 0))",
    ],
    predicate:
      "WHERE ((source_identity ->> 'availability'::text) = 'available'::text)",
    unique: false,
  },
  {
    name: "artifact_activity_events_monitored_retained_target_idx",
    table: "artifact_activity_events",
    migration: "20261013120000_monitored_retained_target_index",
    keyFragments: [
      "organization_id",
      "artifact_id",
      "((after ->> 'kind'::text))",
      "((after ->> 'repositoryFullName'::text))",
      "COALESCE((after ->> 'branchName'::text), (after ->> 'prNumber'::text))",
    ],
    predicate: "WHERE (action = 'monitored_activity_retained'::text)",
    unique: false,
  },
  {
    name: "github_installation_repositories_inst_lower_full_name_idx",
    table: "github_installation_repositories",
    migration: "20260815120000_iss6452_repository_authority_lower_name_indexes",
    keyFragments: ["installation_id", "lower(full_name)"],
    predicate: "WHERE (removed_at IS NULL)",
    unique: false,
  },
  {
    name: "pull_request_detail_org_lower_head_repo_full_name_idx",
    table: "pull_request_detail",
    migration: "20260815120000_iss6452_repository_authority_lower_name_indexes",
    keyFragments: ["organization_id", "lower(head_repository_full_name)"],
    predicate: "WHERE (head_repository_full_name IS NOT NULL)",
    unique: false,
  },
  {
    name: "session_detail_org_logical_last_activity_idx",
    table: "session_detail",
    migration:
      "20261103180450_iss12817_session_detail_logical_last_activity_idx",
    keyFragments: [
      "organization_id",
      "COALESCE(merged_last_activity_at, last_activity_at) DESC",
      "artifact_id DESC",
    ],
    predicate: "WHERE (canonical_copy_id IS NULL)",
    unique: false,
  },
  {
    name: "search_document_org_lower_slug_idx",
    table: "search_document",
    migration: "20260724010000_fea3930_search_document_slug_lookup_index",
    keyFragments: ["organization_id", "lower(slug)"],
    predicate: "WHERE (slug IS NOT NULL)",
    unique: false,
  },
  {
    name: "idx_source_occurrence_null_target_natural_key",
    table: "source_occurrences",
    migration: "20260723200300_fea_3294_agent_component_invocations",
    keyFragments: [
      "definition_version_id",
      "occurrence_type",
      "COALESCE(repo_full_name, ''::text)",
      "COALESCE(repo_path, ''::text)",
      "COALESCE(repo_commit, ''::text)",
      "COALESCE(local_path, ''::text)",
      "COALESCE(pack_id, ''::text)",
    ],
    predicate: "WHERE (compute_target_id IS NULL)",
    unique: true,
  },
];

const PARTIAL_EXPRESSION_INDEX_SQL = `SELECT index_class.relname AS name,
       table_class.relname AS "table",
       pg_get_indexdef(index_rel.indexrelid) AS indexdef
  FROM pg_index AS index_rel
  JOIN pg_class AS index_class ON index_class.oid = index_rel.indexrelid
  JOIN pg_class AS table_class ON table_class.oid = index_rel.indrelid
  JOIN pg_namespace AS namespace ON namespace.oid = index_class.relnamespace
 WHERE namespace.nspname = current_schema()
   AND index_rel.indpred IS NOT NULL
   AND index_rel.indexprs IS NOT NULL
 ORDER BY index_class.relname`;

type CatalogIndexRow = { name: string; table: string; indexdef: string };

describe.skipIf(!process.env.DATABASE_URL)(
  "partial expression indexes PSL cannot declare (integration)",
  () => {
    let ctx: EphemeralDbContext;
    let catalogRows: CatalogIndexRow[];

    beforeAll(async () => {
      ctx = await setupEphemeralDb();
      catalogRows = await ctx.prisma.$queryRawUnsafe<CatalogIndexRow[]>(
        PARTIAL_EXPRESSION_INDEX_SQL
      );
    }, 120_000);

    afterAll(async () => {
      if (ctx) {
        await teardownEphemeralDb(ctx);
      }
    }, 120_000);

    it("has exactly the listed partial expression indexes, so a new one cannot arrive unguarded", () => {
      const expectedNames = INEXPRESSIBLE_INDEXES.map((index) => index.name);
      expectedNames.sort();

      expect(catalogRows.map((row) => row.name)).toEqual(expectedNames);
    });

    it.each(INEXPRESSIBLE_INDEXES)(
      "$name still carries its expression key and partial predicate",
      ({ name, table, migration, keyFragments, predicate, unique }) => {
        const row = catalogRows.find((candidate) => candidate.name === name);

        expect(
          row,
          `${name} is missing — migration ${migration} is the only place it is created`
        ).toBeDefined();
        expect(row?.table).toBe(table);

        for (const fragment of keyFragments) {
          expect(row?.indexdef).toContain(fragment);
        }
        expect(row?.indexdef).toContain(predicate);
        expect(row?.indexdef?.includes("CREATE UNIQUE INDEX")).toBe(unique);
      }
    );
  }
);
