import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(
    import.meta.dirname,
    "../prisma/migrations/20261204230000_iss15183_coordination_edges_retention/migration.sql"
  ),
  "utf8"
);
const statements = sql.split(";");
const addIdentityColumn = /ADD COLUMN\s+"author_identity" JSONB/;
const requiredOrDefault = /NOT NULL|DEFAULT/;
const createIndex = /CREATE INDEX/;
const createUniqueIndex = /CREATE UNIQUE INDEX/;

describe("ISS-15183 coordination/retention DDL", () => {
  it("keeps older message producers compatible with a nullable author snapshot", () => {
    const alter = statements.find((statement) =>
      statement.includes('ALTER TABLE "session_mesh_messages"')
    );
    expect(alter).toMatch(addIdentityColumn);
    expect(alter).not.toMatch(requiredOrDefault);
  });

  it("deduplicates actual delivery evidence within its organization", () => {
    const unique = statements.find((statement) =>
      statement.includes(
        '"session_mesh_coordination_events_organization_id_delivery_i_key"'
      )
    );
    expect(unique).toMatch(createUniqueIndex);
    expect(unique).toContain(
      'ON "session_mesh_coordination_events"("organization_id", "delivery_id")'
    );
    const fk = statements.find((statement) =>
      statement.includes(
        'ADD CONSTRAINT "session_mesh_coordination_events_organization_id_fkey"'
      )
    );
    expect(fk).toContain(
      'FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE'
    );
  });

  it.each([
    ["session_mesh_impact_facts", "occurred_at"],
    ["session_mesh_impact_buckets", "bucket_at"],
    ["session_mesh_target_conflict_observations", "observed_at"],
    ["session_mesh_avoidance_incidents", "delivered_at"],
    ["session_mesh_avoidance_incidents", "stopped_at"],
  ])("indexes the %s retention page by %s", (table, column) => {
    const index = statements.find((statement) =>
      statement.includes(`ON "${table}"("${column}"`)
    );
    expect(index).toMatch(createIndex);
  });

  it("bounds pending coordination claims by next attempt and stable identity", () => {
    const index = statements.find((statement) =>
      statement.includes(
        'ON "session_mesh_coordination_events"("resolved_at", "next_attempt_at", "id")'
      )
    );
    expect(index).toMatch(createIndex);
  });
});
