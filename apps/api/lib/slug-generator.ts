import { ARTIFACT_SLUG_PREFIXES } from "@repo/api/src/types/artifact-slug-prefixes";
import type { DocumentType } from "@repo/api/src/types/document";
import {
  SLUG_COUNTER_KEY,
  type SlugPrefix,
} from "@repo/api/src/types/slug-prefix";
import { withDb } from "@repo/database";
import { nanoid } from "nanoid";

export async function generateSlug(
  organizationId: string,
  typePrefix: SlugPrefix
): Promise<string> {
  const counterPrefix = SLUG_COUNTER_KEY[typePrefix] ?? typePrefix;
  const result = await withDb((db) =>
    db.slugCounter.upsert({
      where: {
        organizationId_typePrefix: {
          organizationId,
          typePrefix: counterPrefix,
        },
      },
      update: {
        currentValue: {
          increment: 1,
        },
      },
      create: {
        organizationId,
        typePrefix: counterPrefix,
        currentValue: 1,
      },
    })
  );

  return `${typePrefix}-${result.currentValue}`;
}

export async function generateArtifactSlug(
  organizationId: string,
  type: DocumentType
): Promise<string> {
  const slugPrefix = ARTIFACT_SLUG_PREFIXES[type];
  return slugPrefix
    ? await generateSlug(organizationId, slugPrefix)
    : nanoid(14);
}
