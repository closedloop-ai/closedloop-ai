import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactTypeIcons,
  GenericArtifactIcon,
} from "../../../shared/components/generic-artifact-surface/preview/components/artifact-icons";

export const INBOX_ARTIFACT_ICONS = {
  [ArtifactType.Document]: ArtifactTypeIcons.Document,
  [ArtifactType.Branch]: ArtifactTypeIcons.Branch,
  [ArtifactType.Session]: ArtifactTypeIcons.Session,
  [ArtifactType.Deployment]: ArtifactTypeIcons.Deployment,
  [ArtifactType.StorybookStory]: GenericArtifactIcon,
} as const;
