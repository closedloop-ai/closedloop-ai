export const SELF_ARTIFACT_LINK_MESSAGE =
  "An artifact cannot be linked to itself";

export const DUPLICATE_ARTIFACT_LINK_MESSAGE =
  "This artifact link already exists";

export const ArtifactLinkErrorCode = {
  SelfLink: "self_link",
} as const;
export type ArtifactLinkErrorCode =
  (typeof ArtifactLinkErrorCode)[keyof typeof ArtifactLinkErrorCode];
