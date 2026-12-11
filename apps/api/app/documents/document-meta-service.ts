import { normalizeArtifactSubtype } from "@repo/api/src/types/artifact";
import type { DocumentSlugMeta } from "@repo/api/src/types/document-slug-meta";
import { expandSlugAliases } from "@repo/api/src/types/slug-prefix";
import { withDb } from "@repo/database";
import { organizationsService } from "@/app/organizations/service";
import { documentWhere } from "@/lib/artifact-adapters";
import { clerkService } from "@/lib/auth/clerk-service";
import type { AuthContext } from "@/lib/auth/with-auth";

export const documentMetaService = {
  async findBySlug(
    slug: string,
    caller: DocumentMetaCaller,
    orgSlug: string | null
  ): Promise<DocumentSlugMeta | null> {
    const organizationId = await resolveMemberOrganizationId(caller, orgSlug);
    if (!organizationId) {
      return null;
    }
    const artifact = await withDb((db) =>
      db.artifact.findFirst({
        where: documentWhere({
          organizationId,
          slug: { in: expandSlugAliases(slug) },
        }),
        select: { name: true, subtype: true, status: true },
      })
    );
    if (!artifact) {
      return null;
    }
    return {
      title: artifact.name,
      type: artifact.subtype
        ? normalizeArtifactSubtype(artifact.subtype)
        : null,
      status: artifact.status,
    };
  },
};

async function resolveMemberOrganizationId(
  caller: DocumentMetaCaller,
  orgSlug: string | null
): Promise<string | null> {
  if (!orgSlug) {
    return caller.organizationId;
  }
  const organization = await organizationsService.findBySlug(orgSlug);
  if (!organization) {
    return null;
  }
  if (organization.id === caller.organizationId) {
    return organization.id;
  }
  if (caller.authMethod !== "session") {
    return null;
  }
  const role = await clerkService.getOrganizationMembershipRole(
    organization.clerkId,
    caller.clerkUserId
  );
  return role ? organization.id : null;
}

type DocumentMetaCaller = Pick<AuthContext, "clerkUserId" | "authMethod"> & {
  organizationId: string;
};
