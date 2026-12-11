import { ArtifactType } from "@repo/api/src/types/artifact";

export const INBOX_ARTIFACT_TYPES: readonly ArtifactType[] = Object.values(
  ArtifactType
).filter((type) => type !== ArtifactType.StorybookStory);
