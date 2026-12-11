import { ArtifactType } from "@repo/api/src/types/artifact";
import type { ComponentProps, ReactNode } from "react";
import {
  EditableArtifactLead,
  GenericArtifactLead,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-cells";
import type { GenericArtifact } from "../../shared/components/generic-artifact-surface/preview/fixtures";
import { ProjectArtifactTitle } from "./project-artifact-title";

type TitleRenderer = (artifact: GenericArtifact, href: string) => ReactNode;

export function useProjectArtifactTitleRenderers({
  artifactTypeOf,
  onCommit,
  onOpenArtifact,
}: {
  artifactTypeOf: (artifactId: string) => ArtifactType | undefined;
  onCommit: ComponentProps<typeof EditableArtifactLead>["onCommit"];
  onOpenArtifact: (artifact: GenericArtifact) => void;
}): { renderBoardTitle: TitleRenderer } {
  const external = (artifact: GenericArtifact) =>
    artifactTypeOf(artifact.id) === ArtifactType.Deployment;
  const isDocument = (artifact: GenericArtifact) =>
    artifactTypeOf(artifact.id) === ArtifactType.Document;
  return {
    renderBoardTitle: (artifact, href) =>
      isDocument(artifact) ? (
        <EditableArtifactLead
          artifact={artifact}
          onCommit={onCommit}
          onOpenArtifact={onOpenArtifact}
          openHref={href}
          showSlug={false}
        />
      ) : (
        <ProjectArtifactTitle
          external={external(artifact)}
          href={href}
          lead={<GenericArtifactLead artifact={artifact} showSlug={false} />}
          title={artifact.title}
        />
      ),
  };
}
