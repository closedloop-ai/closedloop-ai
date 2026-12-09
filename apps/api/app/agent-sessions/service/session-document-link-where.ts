import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import type { Prisma } from "@repo/database";

export const SESSION_DOCUMENT_LINK_TARGET_WHERE = {
  target: { is: { type: ArtifactType.Document } },
} as const satisfies Prisma.ArtifactLinkWhereInput;

export function sessionDocumentLinkWhere(): Prisma.ArtifactLinkWhereInput {
  return {
    linkType: LinkType.RelatesTo,
    ...SESSION_DOCUMENT_LINK_TARGET_WHERE,
  };
}
