import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("ISS-7209 custom-field orphan cleanup", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ connectionString: DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  beforeEach(async () => {
    await client.query("BEGIN");
  });

  afterEach(async () => {
    await client.query("ROLLBACK");
  });

  it("installs the statement-level reaping trigger on artifacts", async () => {
    const trigger = await client.query<{
      tgname: string;
      is_statement: boolean;
    }>(`
        SELECT tgname, (tgtype & 1) = 0 AS is_statement
        FROM pg_trigger
        WHERE tgname = 'artifacts_reap_custom_field_rows'
          AND NOT tgisinternal
      `);
    expect(trigger.rows).toEqual([
      { tgname: "artifacts_reap_custom_field_rows", is_statement: true },
    ]);
  });

  it("reaps SESSION and BRANCH rows when the artifact is deleted, and spares PROJECT", async () => {
    const orgId = await seedOrganization(client);
    const sessionArtifactId = await seedArtifact(client, orgId);
    const branchArtifactId = await seedArtifact(client, orgId);
    const customFieldId = await seedCustomField(client, orgId);
    const projectId = randomUUID();

    for (const [entityType, entityId] of [
      ["SESSION", sessionArtifactId],
      ["BRANCH", branchArtifactId],
      ["PROJECT", projectId],
    ] as const) {
      await seedCustomFieldRows(client, {
        customFieldId,
        orgId,
        entityType,
        entityId,
      });
    }

    await client.query("DELETE FROM artifacts WHERE id = ANY($1::uuid[])", [
      [sessionArtifactId, branchArtifactId],
    ]);

    const values = await client.query<{ entity_type: string }>(
      "SELECT entity_type FROM custom_field_values WHERE custom_field_id = $1",
      [customFieldId]
    );
    const settings = await client.query<{ entity_type: string }>(
      "SELECT entity_type FROM custom_field_settings WHERE custom_field_id = $1",
      [customFieldId]
    );

    expect(values.rows.map((row) => row.entity_type)).toEqual(["PROJECT"]);
    expect(settings.rows.map((row) => row.entity_type)).toEqual(["PROJECT"]);
  });

  it("clears pre-existing orphans when migration 20260820140000 is applied", async () => {
    const orgId = await seedOrganization(client);
    const customFieldId = await seedCustomField(client, orgId);
    const vanishedArtifactId = randomUUID();
    const projectId = randomUUID();

    for (const [entityType, entityId] of [
      ["DOCUMENT", vanishedArtifactId],
      ["SESSION", vanishedArtifactId],
      ["BRANCH", vanishedArtifactId],
      ["PROJECT", projectId],
    ] as const) {
      await seedCustomFieldRows(client, {
        customFieldId,
        orgId,
        entityType,
        entityId,
      });
    }

    await client.query(readOrphanCleanupMigrationSql());

    const values = await client.query<{ entity_type: string }>(
      "SELECT entity_type FROM custom_field_values WHERE custom_field_id = $1",
      [customFieldId]
    );
    const settings = await client.query<{ entity_type: string }>(
      "SELECT entity_type FROM custom_field_settings WHERE custom_field_id = $1",
      [customFieldId]
    );

    expect(values.rows.map((row) => row.entity_type)).toEqual(["PROJECT"]);
    expect(settings.rows.map((row) => row.entity_type)).toEqual(["PROJECT"]);
  });
});

function readOrphanCleanupMigrationSql(): string {
  return readFileSync(
    join(
      import.meta.dirname,
      "..",
      "..",
      "prisma",
      "migrations",
      "20260820140000_iss7209_custom_field_artifact_orphan_cleanup",
      "migration.sql"
    ),
    "utf8"
  );
}

async function seedCustomFieldRows(
  client: Client,
  row: {
    customFieldId: string;
    orgId: string;
    entityType: string;
    entityId: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO custom_field_values
         (id, custom_field_id, organization_id, entity_type, entity_id,
          multi_enum_value_ids, people_value_ids, updated_at)
       VALUES ($1, $2, $3, $4::"CustomFieldEntityType", $5,
               ARRAY[]::uuid[], ARRAY[]::uuid[], now())`,
    [randomUUID(), row.customFieldId, row.orgId, row.entityType, row.entityId]
  );
  await client.query(
    `INSERT INTO custom_field_settings
         (id, custom_field_id, organization_id, entity_type, entity_id)
       VALUES ($1, $2, $3, $4::"CustomFieldEntityType", $5)`,
    [randomUUID(), row.customFieldId, row.orgId, row.entityType, row.entityId]
  );
}

async function seedOrganization(client: Client): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO organizations (id, clerk_id, name, slug, created_at, updated_at)
     VALUES ($1, $2, $3, $4, now(), now())`,
    [id, `iss7209-${id}`, `iss7209-${id}`, `iss7209-${id}`]
  );
  return id;
}

async function seedArtifact(client: Client, orgId: string): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO artifacts (id, organization_id, type, name, status, created_at, updated_at)
     VALUES ($1, $2, 'SESSION'::"ArtifactType", $3, 'active', now(), now())`,
    [id, orgId, `iss7209-${id}`]
  );
  return id;
}

async function seedCustomField(client: Client, orgId: string): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO custom_fields
       (id, organization_id, name, field_type, created_by_id, created_at, updated_at)
     VALUES ($1, $2, $3, 'NUMBER'::"CustomFieldType", NULL, now(), now())`,
    [id, orgId, `iss7209-${id}`]
  );
  return id;
}
