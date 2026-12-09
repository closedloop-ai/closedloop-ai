export const BatchMutationRoute = {
  DocumentsUpdateStatus: "/documents/batch-update-status",
  DocumentsUpdatePriority: "/documents/batch-update-priority",
  DocumentsUpdateAssignee: "/documents/batch-update-assignee/v2",
  DocumentsMove: "/documents/batch-move",
  DocumentsDelete: "/documents/batch-delete",
  EntityTags: "/entity-tags/batch",
  EntityTagsRemove: "/entity-tags/batch-remove",
  AgentSessionsAssign: "/agent-sessions/bulk-assign",
  ArtifactLinksMove: "/artifact-links/batch-move",
  ArtifactsFavorites: "/artifacts/favorites/batch/v2",
} as const;
export type BatchMutationRoute =
  (typeof BatchMutationRoute)[keyof typeof BatchMutationRoute];
