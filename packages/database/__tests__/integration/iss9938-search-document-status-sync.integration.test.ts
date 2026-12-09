import { IssueStatus } from "@repo/api/src/types/document";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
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
import { ArtifactType, LoopStatus } from "../../generated/enums";
import {
  readProjection,
  seedArtifact,
  seedLoop,
  seedOrganization,
  seedProjectionRow,
  seedUser,
} from "./search-document-migration-fixtures";

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)(
  "ISS-9938 search_document status sync triggers",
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

    it("mirrors a document's status change and touches nothing else on the row", async () => {
      const organizationId = await seedOrganization(client);
      const documentId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });
      const row = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: documentId,
        status: IssueStatus.InProgress,
      });
      const before = await readProjection(client, row);

      await setArtifactStatus(client, documentId, IssueStatus.Done);

      const after = await readProjection(client, row);
      expect(after.status).toBe(IssueStatus.Done);
      expect(after.updatedAt).toEqual(before.updatedAt);
    });

    it("leaves a sibling document, another type's row and another organization's rows alone", async () => {
      const organizationId = await seedOrganization(client);
      const otherOrganizationId = await seedOrganization(client);
      const documentId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });
      const siblingId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });
      const otherOrgDocumentId = await seedArtifact(
        client,
        otherOrganizationId,
        { type: ArtifactType.DOCUMENT, status: IssueStatus.InProgress }
      );
      const row = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: documentId,
        status: IssueStatus.InProgress,
      });
      const siblingRow = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: siblingId,
        status: IssueStatus.InProgress,
      });
      const otherTypeRow = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Loop,
        entityId: documentId,
        status: IssueStatus.InProgress,
      });
      const crossOrgRow = await seedProjectionRow(client, otherOrganizationId, {
        entityType: SearchEntityType.Document,
        entityId: documentId,
        status: IssueStatus.InProgress,
      });
      const otherOrgRow = await seedProjectionRow(client, otherOrganizationId, {
        entityType: SearchEntityType.Document,
        entityId: otherOrgDocumentId,
        status: IssueStatus.InProgress,
      });

      await setArtifactStatus(client, documentId, IssueStatus.Done);

      expect((await readProjection(client, row)).status).toBe(IssueStatus.Done);
      for (const untouched of [
        siblingRow,
        otherTypeRow,
        crossOrgRow,
        otherOrgRow,
      ]) {
        expect((await readProjection(client, untouched)).status).toBe(
          IssueStatus.InProgress
        );
      }
    });

    it("ignores a SESSION artifact's status write, even with a document row under its id", async () => {
      const organizationId = await seedOrganization(client);
      const sessionId = await seedArtifact(client, organizationId, {
        type: ArtifactType.SESSION,
        status: SESSION_STATUS.ACTIVE,
      });
      const row = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: sessionId,
        status: SESSION_STATUS.ACTIVE,
      });

      await setArtifactStatus(client, sessionId, SESSION_STATUS.INACTIVE);

      expect((await readProjection(client, row)).status).toBe(
        SESSION_STATUS.ACTIVE
      );
    });

    it("rolls back with the status write", async () => {
      const organizationId = await seedOrganization(client);
      const documentId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });
      const row = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: documentId,
        status: IssueStatus.InProgress,
      });

      await client.query("SAVEPOINT status_write");
      await setArtifactStatus(client, documentId, IssueStatus.Done);
      expect((await readProjection(client, row)).status).toBe(IssueStatus.Done);
      await client.query("ROLLBACK TO SAVEPOINT status_write");

      expect((await readProjection(client, row)).status).toBe(
        IssueStatus.InProgress
      );
    });

    it("neither fails nor inserts when the document has no projection row", async () => {
      const organizationId = await seedOrganization(client);
      const documentId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });

      await setArtifactStatus(client, documentId, IssueStatus.Done);

      const rows = await client.query(
        'SELECT 1 FROM "search_document" WHERE "organization_id" = $1 AND "entity_id" = $2',
        [organizationId, documentId]
      );
      expect(rows.rowCount).toBe(0);
    });

    it("does not rewrite a row that already holds the status", async () => {
      const organizationId = await seedOrganization(client);
      const documentId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });
      const row = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: documentId,
        status: IssueStatus.InProgress,
      });
      const initial = await readProjection(client, row);

      await setArtifactStatus(client, documentId, IssueStatus.InProgress);
      expect((await readProjection(client, row)).ctid).toBe(initial.ctid);

      const aheadDocumentId = await seedArtifact(client, organizationId, {
        type: ArtifactType.DOCUMENT,
        status: IssueStatus.InProgress,
      });
      const aheadRow = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Document,
        entityId: aheadDocumentId,
        status: IssueStatus.Done,
      });
      const aheadInitial = await readProjection(client, aheadRow);

      await setArtifactStatus(client, aheadDocumentId, IssueStatus.Done);

      const aheadAfter = await readProjection(client, aheadRow);
      expect(aheadAfter.status).toBe(IssueStatus.Done);
      expect(aheadAfter.ctid).toBe(aheadInitial.ctid);
    });

    it("leaves a loop's projection row alone when the loop's status changes", async () => {
      const organizationId = await seedOrganization(client);
      const userId = await seedUser(client, organizationId);
      const loopId = await seedLoop(client, organizationId, {
        userId,
        status: LoopStatus.PENDING,
      });
      const row = await seedProjectionRow(client, organizationId, {
        entityType: SearchEntityType.Loop,
        entityId: loopId,
        status: LoopStatus.PENDING,
      });

      await client.query(
        'UPDATE "loops" SET "status" = $2::"LoopStatus" WHERE "id" = $1',
        [loopId, LoopStatus.COMPLETED]
      );

      expect((await readProjection(client, row)).status).toBe(
        LoopStatus.PENDING
      );
    });
  }
);

async function setArtifactStatus(
  client: Client,
  artifactId: string,
  status: string
): Promise<void> {
  await client.query('UPDATE "artifacts" SET "status" = $2 WHERE "id" = $1', [
    artifactId,
    status,
  ]);
}
