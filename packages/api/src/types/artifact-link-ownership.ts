import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  type ArtifactLink,
  type ArtifactLinkEndpoint,
  ArtifactLinkOrigin,
  ArtifactType,
  LinkType,
  SYNC_OWNED_ARTIFACT_LINK_ORIGINS,
} from "./artifact.ts";
import { SessionArtifactLinkKind } from "./session-pr-link-metadata.ts";

const SESSION_LANE_LINK_KINDS: ReadonlySet<unknown> = new Set(
  Object.values(SessionArtifactLinkKind)
);

const SYNC_OWNED_ORIGINS: ReadonlySet<unknown> = new Set(
  SYNC_OWNED_ARTIFACT_LINK_ORIGINS
);

export function isSyncOwnedArtifactLink(
  link: Pick<ArtifactLink, "linkType" | "metadata"> & {
    source: Pick<ArtifactLinkEndpoint, "type">;
  }
): boolean {
  const metadata = link.metadata;
  if (!metadata) {
    return false;
  }
  const origin = metadata[ARTIFACT_LINK_ORIGIN_METADATA_KEY];
  if (origin === ArtifactLinkOrigin.Manual) {
    return false;
  }
  if (
    SESSION_LANE_LINK_KINDS.has(metadata.linkKind) ||
    SYNC_OWNED_ORIGINS.has(origin)
  ) {
    return true;
  }
  return (
    !Object.hasOwn(metadata, ARTIFACT_LINK_ORIGIN_METADATA_KEY) &&
    link.linkType === LinkType.RelatesTo &&
    link.source.type === ArtifactType.Session &&
    typeof metadata.method === "string" &&
    metadata.method.length > 0
  );
}
