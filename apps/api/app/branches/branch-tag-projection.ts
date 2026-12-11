import type {
  BranchRow,
  BranchTagPermissions,
} from "@repo/api/src/types/branch";
import {
  artifactTagPermissionsForAuth,
  artifactTagsSelect,
  artifactTagsSelectForOrganization,
  projectArtifactTags,
} from "@/app/tags/artifact-tag-projection";
import type { AuthContext } from "@/lib/auth/with-auth";

export const branchTagArtifactsSelect = artifactTagsSelect;

export const branchTagArtifactsSelectForOrganization =
  artifactTagsSelectForOrganization;

type BranchTagRelation = {
  tag: {
    id: string;
    name: string;
    color: string;
    organizationId: string;
  };
};

type BranchTagProjection = Pick<
  BranchRow,
  "tagAvailability" | "tagPermissions" | "tags"
>;

export function projectBranchTags(
  relations: readonly BranchTagRelation[] | undefined,
  organizationId: string,
  permissions?: BranchTagPermissions
): BranchTagProjection {
  return projectArtifactTags(relations, organizationId, permissions);
}

export function branchTagPermissionsForAuth(
  context: AuthContext
): BranchTagPermissions {
  return artifactTagPermissionsForAuth(context);
}
