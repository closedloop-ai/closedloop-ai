import { randomUUID } from "node:crypto";
import { DocumentType } from "@repo/api/src/types/document";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentTemplatesService } from "../../app/templates/service";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

const ORG_ID = randomUUID();
const USER_ID = randomUUID();

describe.skipIf(!hasDatabase)(
  "ISS-4532 ensureDefaultTemplates concurrency against REAL Postgres",
  () => {
    beforeAll(async () => {
      await withDb(async (db) => {
        await db.organization.create({
          data: {
            id: ORG_ID,
            clerkId: `clerk_org_${ORG_ID}`,
            name: "ISS-4532 Seed Race Org",
            slug: `iss4532-seed-race-${ORG_ID}`,
          },
        });
        await db.user.create({
          data: {
            id: USER_ID,
            organizationId: ORG_ID,
            clerkId: `clerk_user_${USER_ID}`,
            email: "seed.race@example.com",
            firstName: "Seed",
            lastName: "Race",
          },
        });
      });
    });

    afterAll(async () => {
      await withDb(async (db) => {
        await db.artifact.deleteMany({ where: { organizationId: ORG_ID } });
        await db.user.deleteMany({ where: { organizationId: ORG_ID } });
        await db.organization.deleteMany({ where: { id: ORG_ID } });
      });
    });

    it("two concurrent top-level seeders leave exactly ONE PRD template + ONE initial version", async () => {
      const results = await Promise.allSettled([
        documentTemplatesService.ensureDefaultTemplates(ORG_ID, USER_ID),
        documentTemplatesService.ensureDefaultTemplates(ORG_ID, USER_ID),
      ]);

      const rejected = results.filter((r) => r.status === "rejected");
      expect(rejected).toEqual([]);

      const templates = await withDb((db) =>
        db.artifact.findMany({
          where: {
            organizationId: ORG_ID,
            type: ArtifactType.DOCUMENT,
            subtype: DocumentType.Template,
            templateForType: DocumentType.Prd,
          },
          select: { id: true, templateForType: true },
        })
      );
      expect(templates).toHaveLength(1);
      expect(templates[0].templateForType).toBe(DocumentType.Prd);

      const details = await withDb((db) =>
        db.documentDetail.findMany({
          where: {
            templateForType: DocumentType.Prd,
            artifact: { organizationId: ORG_ID, type: ArtifactType.DOCUMENT },
          },
          select: { artifactId: true },
        })
      );
      expect(details).toHaveLength(1);
      expect(details[0].artifactId).toBe(templates[0].id);

      const versions = await withDb((db) =>
        db.documentVersion.findMany({
          where: { documentId: templates[0].id },
          select: { id: true, version: true },
        })
      );
      expect(versions).toHaveLength(1);
      expect(versions[0].version).toBe(2);
    });

    it("the restored partial unique index rejects a second (org, PRD) template", async () => {
      await expect(
        withDb((db) =>
          db.artifact.create({
            data: {
              organizationId: ORG_ID,
              type: ArtifactType.DOCUMENT,
              subtype: DocumentType.Template,
              templateForType: DocumentType.Prd,
              projectId: null,
              createdById: USER_ID,
              name: "Duplicate PRD Template",
              slug: `dup-prd-${randomUUID()}`,
              status: "DRAFT",
            },
          })
        )
      ).rejects.toThrow();
    });
  }
);
