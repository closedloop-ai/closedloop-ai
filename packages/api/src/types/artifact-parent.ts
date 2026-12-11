import type { AgentSessionSourceArtifactSummary } from "./agent-session.ts";
import type { ArtifactType } from "./artifact.ts";

export type ArtifactParentSummary = AgentSessionSourceArtifactSummary & {
  type: ArtifactType;
};
