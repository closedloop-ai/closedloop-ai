import { DocumentType } from "@repo/api/src/types/document";
import { Prisma } from "@repo/database";

export function isFrozenTemplateType(
  subtype: string | null | undefined
): boolean {
  return subtype === DocumentType.Template;
}

export function notFrozenTemplateSql() {
  return Prisma.sql`AND "subtype" IS DISTINCT FROM ${DocumentType.Template}::"ArtifactSubtype"`;
}

export function notFrozenTemplateWhere() {
  return {
    OR: [{ subtype: null }, { subtype: { not: DocumentType.Template } }],
  };
}
