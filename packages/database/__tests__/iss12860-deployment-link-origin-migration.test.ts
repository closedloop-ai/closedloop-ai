import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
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

const MIGRATION_SQL = readFileSync(
  join(
    import.meta.dirname,
    "..",
    "prisma",
    "migrations",
    "20261028120000_iss12860_deployment_link_origin",
    "migration.sql"
  ),
  "utf8"
);

const DATABASE_URL = process.env.DATABASE_URL;

const ORG_ID = "01a20000-0000-7000-8000-000000000001";
const BRANCH_ID = "01a20000-0000-7000-8000-000000000010";
const OTHER_BRANCH_ID = "01a20000-0000-7000-8000-000000000011";
const DOCUMENT_ID = "01a20000-0000-7000-8000-000000000012";
const DEPLOYMENT_ID = "01a20000-0000-7000-8000-000000000020";
const OTHER_BRANCH_DEPLOYMENT_ID = "01a20000-0000-7000-8000-000000000021";
const MANUAL_DEPLOYMENT_ID = "01a20000-0000-7000-8000-000000000022";
const KEPT_KEY_DEPLOYMENT_ID = "01a20000-0000-7000-8000-000000000023";
const MATCHING_LINK_ID = "01a20000-0000-7000-8000-000000000030";
const MISMATCHED_BRANCH_LINK_ID = "01a20000-0000-7000-8000-000000000031";
const DOCUMENT_BRANCH_LINK_ID = "01a20000-0000-7000-8000-000000000032";
const MANUAL_LINK_ID = "01a20000-0000-7000-8000-000000000033";
const KEPT_KEY_LINK_ID = "01a20000-0000-7000-8000-000000000034";

describe.skipIf(!DATABASE_URL)(
  "ISS-12860 deployment link origin migration",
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
      await seedFixture(client);
    });

    afterEach(async () => {
      await client.query("ROLLBACK");
    });

    it("marks only branch-to-deployment links that deployment_detail names", async () => {
      await client.query(MIGRATION_SQL);

      expect(await readMetadata(client)).toEqual({
        [MATCHING_LINK_ID]: {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
            ArtifactLinkOrigin.GithubDeployment,
        },
        [MISMATCHED_BRANCH_LINK_ID]: null,
        [DOCUMENT_BRANCH_LINK_ID]: null,
        [MANUAL_LINK_ID]: {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
        },
        [KEPT_KEY_LINK_ID]: {
          note: "kept",
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
            ArtifactLinkOrigin.GithubDeployment,
        },
      });
    });

    it("changes nothing on a second run", async () => {
      const first = await client.query(MIGRATION_SQL);
      const afterFirst = await readMetadata(client);

      const second = await client.query(MIGRATION_SQL);

      expect(first.rowCount).toBe(2);
      expect(second.rowCount).toBe(0);
      expect(await readMetadata(client)).toEqual(afterFirst);
    });
  }
);

async function seedFixture(db: Client): Promise<void> {
  await db.query(
    `INSERT INTO organizations (id, clerk_id, name, slug, updated_at)
     VALUES ($1, 'clerk_iss12860', 'ISS-12860 org', 'iss-12860-org', now())`,
    [ORG_ID]
  );
  const artifacts: [string, ArtifactType][] = [
    [BRANCH_ID, ArtifactType.Branch],
    [OTHER_BRANCH_ID, ArtifactType.Branch],
    [DOCUMENT_ID, ArtifactType.Document],
    [DEPLOYMENT_ID, ArtifactType.Deployment],
    [OTHER_BRANCH_DEPLOYMENT_ID, ArtifactType.Deployment],
    [MANUAL_DEPLOYMENT_ID, ArtifactType.Deployment],
    [KEPT_KEY_DEPLOYMENT_ID, ArtifactType.Deployment],
  ];
  for (const [id, type] of artifacts) {
    await db.query(
      `INSERT INTO artifacts (id, organization_id, type, name, status, updated_at)
       VALUES ($1, $2, $3::"ArtifactType", $4, 'ACTIVE', now())`,
      [id, ORG_ID, type, `ISS-12860 ${type}`]
    );
  }
  const deployments: [string, string][] = [
    [DEPLOYMENT_ID, BRANCH_ID],
    [OTHER_BRANCH_DEPLOYMENT_ID, OTHER_BRANCH_ID],
    [MANUAL_DEPLOYMENT_ID, BRANCH_ID],
    [KEPT_KEY_DEPLOYMENT_ID, BRANCH_ID],
  ];
  for (const [artifactId, branchArtifactId] of deployments) {
    await db.query(
      `INSERT INTO deployment_detail (artifact_id, branch_artifact_id)
       VALUES ($1, $2)`,
      [artifactId, branchArtifactId]
    );
  }
  const links: [string, string, string, object | null][] = [
    [MATCHING_LINK_ID, BRANCH_ID, DEPLOYMENT_ID, null],
    [MISMATCHED_BRANCH_LINK_ID, BRANCH_ID, OTHER_BRANCH_DEPLOYMENT_ID, null],
    [DOCUMENT_BRANCH_LINK_ID, DOCUMENT_ID, BRANCH_ID, null],
    [
      MANUAL_LINK_ID,
      BRANCH_ID,
      MANUAL_DEPLOYMENT_ID,
      { [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual },
    ],
    [KEPT_KEY_LINK_ID, BRANCH_ID, KEPT_KEY_DEPLOYMENT_ID, { note: "kept" }],
  ];
  for (const [id, sourceId, targetId, metadata] of links) {
    await db.query(
      `INSERT INTO artifact_links (id, organization_id, source_id, target_id, link_type, metadata)
       VALUES ($1, $2, $3, $4, $5::"LinkType", $6::jsonb)`,
      [
        id,
        ORG_ID,
        sourceId,
        targetId,
        LinkType.Produces,
        metadata === null ? null : JSON.stringify(metadata),
      ]
    );
  }
}

async function readMetadata(
  db: Client
): Promise<Record<string, unknown | null>> {
  const result = await db.query<{ id: string; metadata: unknown | null }>(
    "SELECT id, metadata FROM artifact_links WHERE organization_id = $1",
    [ORG_ID]
  );
  return Object.fromEntries(result.rows.map((row) => [row.id, row.metadata]));
}
