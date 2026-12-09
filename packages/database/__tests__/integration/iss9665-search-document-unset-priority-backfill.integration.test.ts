import { randomUUID } from "node:crypto";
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
import {
  migrationWithCeiling,
  seedOrganization,
  shippedMigrationSql,
  TEST_CEILING,
} from "./search-document-migration-fixtures";

const DATABASE_URL = process.env.DATABASE_URL;

const MIGRATION =
  "20260907140000_iss9665_search_document_unset_priority_backfill";

const CEILING_RAISE_RE = /ISS-9665: more than 2 search_document rows/;

const ARTIFACT_TYPE = "DOCUMENT";

describe.skipIf(!DATABASE_URL)(
  "ISS-9665 search_document unset-priority backfill",
  () => {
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

    it("clears the fabricated MEDIUM and nothing else", async () => {
      const organizationId = await seedOrganization(client);

      const stale = await seedProjectedDocument(client, organizationId, {
        artifactPriority: null,
        projectedPriority: "MEDIUM",
      });
      const genuineMedium = await seedProjectedDocument(
        client,
        organizationId,
        { artifactPriority: "MEDIUM", projectedPriority: "MEDIUM" }
      );
      const alreadyNull = await seedProjectedDocument(client, organizationId, {
        artifactPriority: null,
        projectedPriority: null,
      });
      const otherDrift = await seedProjectedDocument(client, organizationId, {
        artifactPriority: null,
        projectedPriority: "HIGH",
      });
      const projectRow = await seedProjectionRow(client, organizationId, {
        entityType: "project",
        entityId: randomUUID(),
        priority: "MEDIUM",
      });

      await client.query(shippedMigrationSql(MIGRATION));

      expect(await readProjectedPriority(client, stale)).toBeNull();
      expect(await readProjectedPriority(client, genuineMedium)).toBe("MEDIUM");
      expect(await readProjectedPriority(client, alreadyNull)).toBeNull();
      expect(await readProjectedPriority(client, otherDrift)).toBe("HIGH");
      expect(await readProjectedPriority(client, projectRow)).toBe("MEDIUM");
    });

    it("does not reach across organizations", async () => {
      const ownerOrg = await seedOrganization(client);
      const otherOrg = await seedOrganization(client);
      const artifactId = await seedArtifact(client, ownerOrg, null);
      const crossOrgRow = await seedProjectionRow(client, otherOrg, {
        entityType: "document",
        entityId: artifactId,
        priority: "MEDIUM",
      });

      await client.query(shippedMigrationSql(MIGRATION));

      expect(await readProjectedPriority(client, crossOrgRow)).toBe("MEDIUM");
    });

    it("leaves updated_at alone", async () => {
      const organizationId = await seedOrganization(client);
      const stale = await seedProjectedDocument(client, organizationId, {
        artifactPriority: null,
        projectedPriority: "MEDIUM",
      });
      const before = await readProjectedUpdatedAt(client, stale);

      await client.query(shippedMigrationSql(MIGRATION));

      expect(await readProjectedUpdatedAt(client, stale)).toEqual(before);
    });

    it("is idempotent — a second run writes nothing", async () => {
      const organizationId = await seedOrganization(client);
      const stale = await seedProjectedDocument(client, organizationId, {
        artifactPriority: null,
        projectedPriority: "MEDIUM",
      });

      await client.query(shippedMigrationSql(MIGRATION));
      await client.query(shippedMigrationSql(MIGRATION));

      expect(await readProjectedPriority(client, stale)).toBeNull();
    });

    it("aborts above the ceiling and commits nothing", async () => {
      const organizationId = await seedOrganization(client);
      const rows = [
        await seedProjectedDocument(client, organizationId, {
          artifactPriority: null,
          projectedPriority: "MEDIUM",
        }),
        await seedProjectedDocument(client, organizationId, {
          artifactPriority: null,
          projectedPriority: "MEDIUM",
        }),
        await seedProjectedDocument(client, organizationId, {
          artifactPriority: null,
          projectedPriority: "MEDIUM",
        }),
      ];

      await client.query("SAVEPOINT before_ceiling");
      await expect(
        client.query(migrationWithCeiling(MIGRATION, TEST_CEILING))
      ).rejects.toThrow(CEILING_RAISE_RE);
      await client.query("ROLLBACK TO SAVEPOINT before_ceiling");

      for (const row of rows) {
        expect(await readProjectedPriority(client, row)).toBe("MEDIUM");
      }
    });
  }
);

async function seedArtifact(
  client: Client,
  organizationId: string,
  priority: string | null
): Promise<string> {
  const artifactId = randomUUID();
  await client.query(
    `INSERT INTO artifacts (id, organization_id, type, name, status, priority, created_at, updated_at)
     VALUES ($1, $2, $3::"ArtifactType", $4, $5, $6::"Priority", now(), now())`,
    [
      artifactId,
      organizationId,
      ARTIFACT_TYPE,
      `iss9665-${artifactId}`,
      "DRAFT",
      priority,
    ]
  );
  return artifactId;
}

async function seedProjectionRow(
  client: Client,
  organizationId: string,
  row: { entityType: string; entityId: string; priority: string | null }
): Promise<string> {
  const id = randomUUID();
  await client.query(
    `INSERT INTO search_document
       (id, organization_id, entity_type, entity_id, title, priority, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, now())`,
    [
      id,
      organizationId,
      row.entityType,
      row.entityId,
      `iss9665-${id}`,
      row.priority,
    ]
  );
  return id;
}

async function seedProjectedDocument(
  client: Client,
  organizationId: string,
  values: { artifactPriority: string | null; projectedPriority: string | null }
): Promise<string> {
  const artifactId = await seedArtifact(
    client,
    organizationId,
    values.artifactPriority
  );
  return await seedProjectionRow(client, organizationId, {
    entityId: artifactId,
    entityType: "document",
    priority: values.projectedPriority,
  });
}

async function readProjectedPriority(
  client: Client,
  id: string
): Promise<string | null> {
  const result = await client.query<{ priority: string | null }>(
    'SELECT "priority" FROM "search_document" WHERE "id" = $1',
    [id]
  );
  return result.rows[0].priority;
}

async function readProjectedUpdatedAt(
  client: Client,
  id: string
): Promise<Date> {
  const result = await client.query<{ updated_at: Date }>(
    'SELECT "updated_at" FROM "search_document" WHERE "id" = $1',
    [id]
  );
  return result.rows[0].updated_at;
}
