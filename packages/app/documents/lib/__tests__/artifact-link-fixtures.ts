import {
  type ArtifactLinkEndpoint,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";

export function makeLinkEndpoint(
  overrides: Partial<ArtifactLinkEndpoint> = {}
): ArtifactLinkEndpoint {
  return {
    id: "endpoint-1",
    organizationId: "org-1",
    projectId: "project-1",
    type: ArtifactType.Document,
    subtype: ArtifactSubtype.Feature,
    name: "Endpoint name",
    slug: "ISS-1",
    status: DocumentStatus.Draft,
    priority: Priority.Medium,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: null,
    createdAt: new Date("2024-01-01T00:00:00Z"),
    createdById: "user-1",
    updatedAt: new Date("2024-01-02T00:00:00Z"),
    ...overrides,
  };
}

export function makeResolvedLink(
  id: string,
  source: Partial<ArtifactLinkEndpoint>,
  targetId = "target-1"
): ArtifactLinkWithEndpoints {
  const sourceEndpoint = makeLinkEndpoint(source);
  return {
    id,
    organizationId: "org-1",
    sourceId: sourceEndpoint.id,
    targetId,
    linkType: LinkType.Produces,
    metadata: null,
    createdAt: new Date("2024-01-03T00:00:00Z"),
    source: sourceEndpoint,
    target: makeLinkEndpoint({ id: targetId, name: "Target" }),
  };
}
