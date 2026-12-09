import { randomUUID } from "node:crypto";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { CustomFieldSortDirection } from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { customFieldValuesService } from "@/app/custom-fields/values-service";
import { documentListRead } from "@/app/documents/document-list-read";
import { usersService } from "@/app/users/service";

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

async function seedDocumentArtifact(organizationId: string): Promise<string> {
  const artifact = await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.DOCUMENT,
        subtype: ArtifactSubtype.FEATURE,
        status: DocumentStatus.Draft,
        name: `Doc ${randomUUID()}`,
      },
    })
  );
  return artifact.id;
}

async function seedPeopleField(organizationId: string): Promise<string> {
  const field = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId,
        name: `Owner ${randomUUID()}`,
        fieldType: CustomFieldType.People,
        entityTypes: [CustomFieldEntityType.Document],
        isSortable: true,
      },
    })
  );
  return field.id;
}

function readStoredDisplayValue(
  fieldId: string,
  entityId: string
): Promise<string | null> {
  return withDb(async (db) => {
    const row = await db.customFieldValue.findFirstOrThrow({
      where: { customFieldId: fieldId, entityId },
      select: { displayValue: true },
    });
    return row.displayValue;
  });
}

describe.skipIf(!hasDatabase)(
  "PEOPLE custom field display value after a rename (ISS-7215)",
  () => {
    it("renders the NEW name while the cached column still holds the OLD one", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          firstName: "Tamsin",
          lastName: "Bramley",
        });
        const fieldId = await seedPeopleField(organizationId);
        const entityId = await seedDocumentArtifact(organizationId);

        const written = await customFieldValuesService.setValueForEntity(
          fieldId,
          CustomFieldEntityType.Document,
          entityId,
          organizationId,
          [user.id]
        );
        expect(written.displayValue).toBe("Tamsin B.");

        await withDb((db) =>
          db.user.update({
            where: { id: user.id },
            data: { lastName: "Test" },
          })
        );

        const [reread] = await customFieldValuesService.getValuesForEntity(
          CustomFieldEntityType.Document,
          entityId,
          organizationId
        );

        expect(reread.displayValue).toBe("Tamsin T.");
        expect(reread.peopleValues.map((p) => p.lastName)).toEqual(["Test"]);

        expect(await readStoredDisplayValue(fieldId, entityId)).toBe(
          "Tamsin B."
        );
      });
    });

    it("keeps the stored column NON-EMPTY for PEOPLE, unlike a reference value", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId, {
          firstName: "Ada",
          lastName: "Lovelace",
        });
        const fieldId = await seedPeopleField(organizationId);
        const entityId = await seedDocumentArtifact(organizationId);

        await customFieldValuesService.setValueForEntity(
          fieldId,
          CustomFieldEntityType.Document,
          entityId,
          organizationId,
          [user.id]
        );

        expect(await readStoredDisplayValue(fieldId, entityId)).toBe("Ada L.");
      });
    });

    it("orders both the rendered string and the projected users by the stored ids", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const ada = await createTestUser(organizationId, {
          firstName: "Ada",
          lastName: "Lovelace",
        });
        const alan = await createTestUser(organizationId, {
          firstName: "Alan",
          lastName: "Turing",
        });
        const fieldId = await seedPeopleField(organizationId);
        const entityId = await seedDocumentArtifact(organizationId);

        const written = await customFieldValuesService.setValueForEntity(
          fieldId,
          CustomFieldEntityType.Document,
          entityId,
          organizationId,
          [alan.id, ada.id]
        );

        expect(written.displayValue).toBe("Alan T., Ada L.");
        expect(await readStoredDisplayValue(fieldId, entityId)).toBe(
          "Alan T., Ada L."
        );

        const [reread] = await customFieldValuesService.getValuesForEntity(
          CustomFieldEntityType.Document,
          entityId,
          organizationId
        );
        expect(reread.displayValue).toBe("Alan T., Ada L.");
        expect(reread.peopleValues.map((p) => p.id)).toEqual([alan.id, ada.id]);
      });
    });

    it("sorts by the NEW name after a rename through a production writer, with no custom-field write (ISS-8970)", async () => {
      await autoRollbackTransaction(async () => {
        const organizationId = await createTestOrganization();
        const early = await createTestUser(organizationId, {
          firstName: "Ada",
          lastName: "Lovelace",
        });
        const late = await createTestUser(organizationId, {
          firstName: "Zoe",
          lastName: "Zimmer",
        });
        const fieldId = await seedPeopleField(organizationId);
        const earlyDoc = await seedDocumentArtifact(organizationId);
        const lateDoc = await seedDocumentArtifact(organizationId);
        await customFieldValuesService.setValueForEntity(
          fieldId,
          CustomFieldEntityType.Document,
          earlyDoc,
          organizationId,
          [early.id]
        );
        await customFieldValuesService.setValueForEntity(
          fieldId,
          CustomFieldEntityType.Document,
          lateDoc,
          organizationId,
          [late.id]
        );

        const orderAsc = async () =>
          (
            await documentListRead.findAllDocuments({
              organizationId,
              artifactIds: [lateDoc, earlyDoc],
              customFieldSort: {
                fieldId,
                direction: CustomFieldSortDirection.Asc,
              },
            })
          ).map((document) => document.id);
        expect(await orderAsc()).toEqual([earlyDoc, lateDoc]);

        await usersService.updateByClerkId(
          late.clerkId,
          { firstName: "Aaron", lastName: "Aardvark" },
          new Date("2026-01-01T00:00:00Z")
        );

        expect(await orderAsc()).toEqual([lateDoc, earlyDoc]);
        expect(await readStoredDisplayValue(fieldId, lateDoc)).toBe("Aaron A.");
      });
    });
  }
);
