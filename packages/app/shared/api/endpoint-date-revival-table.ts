export type EndpointStringOnlyDateKeys = {
  route: string;
  keys: readonly string[];
};

export const ENDPOINT_STRING_ONLY_DATE_KEYS: readonly EndpointStringOnlyDateKeys[] =
  [
    {
      keys: ["lastSeenAt"],
      route: "/agent-components",
    },
    {
      keys: ["closedAt", "createdAt", "dueDate", "mergedAt"],
      route: "/agent-components/[slug]",
    },
    {
      keys: ["lastSeenAt"],
      route: "/agent-components/[slug]/invocations",
    },
    {
      keys: ["createdAt", "dueDate"],
      route: "/agent-components/[slug]/sessions",
    },
    {
      keys: ["lastSeenAt"],
      route: "/agent-components/page-data",
    },
    {
      keys: [],
      route: "/agent-components/ranking",
    },
    {
      keys: ["lastSeenAt"],
      route: "/agent-components/source-occurrences",
    },
    {
      keys: ["createdAt", "dueDate"],
      route: "/agent-sessions",
    },
    {
      keys: ["createdAt", "dueDate"],
      route: "/agent-sessions/[id]",
    },
    {
      keys: ["createdAt"],
      route: "/agent-sessions/[id]/events",
    },
    {
      keys: ["lastSeenAt"],
      route: "/agent-sessions/[id]/invocation-tree",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/agent-sessions/[id]/trace-comments",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/agent-sessions/[id]/trace-comments/[commentId]",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/agent-sessions/[id]/trace-comments/[commentId]/replies",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/agent-sessions/[id]/trace-comments/[commentId]/retry-sync",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/agent-sessions/[id]/trace-comments/[commentId]/sync-abandoned",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/agent-sessions/[id]/trace-comments/by-client-id/[clientId]",
    },
    {
      keys: [],
      route: "/agent-sessions/analytics",
    },
    {
      keys: [],
      route: "/agent-sessions/bulk-assign",
    },
    {
      keys: [],
      route: "/agent-sessions/export",
    },
    {
      keys: [],
      route: "/agent-sessions/status-counts",
    },
    {
      keys: [],
      route: "/agent-sessions/usage",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/artifacts/[id]/comments",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/artifacts/[id]/comments/attachments/drafts",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/artifacts/[id]/comments/attachments/resolve",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/artifacts/[id]/comments/threads",
    },
    {
      keys: [
        "closedAt",
        "createdAt",
        "lastActivityAt",
        "mergedAt",
        "startedAt",
        "updatedAt",
      ],
      route: "/branches",
    },
    {
      keys: [
        "closedAt",
        "createdAt",
        "dueDate",
        "endedAt",
        "lastActivityAt",
        "mergedAt",
        "startedAt",
        "updatedAt",
      ],
      route: "/branches/[id]",
    },
    {
      keys: ["createdAt", "updatedAt"],
      route: "/branches/[id]/comments",
    },
    {
      keys: [
        "closedAt",
        "createdAt",
        "dueDate",
        "endedAt",
        "lastActivityAt",
        "mergedAt",
        "startedAt",
        "updatedAt",
      ],
      route: "/branches/[id]/refresh",
    },
    {
      keys: [
        "closedAt",
        "createdAt",
        "dueDate",
        "endedAt",
        "lastActivityAt",
        "mergedAt",
        "startedAt",
        "updatedAt",
      ],
      route: "/branches/[id]/selected-pull-request",
    },
    {
      keys: ["createdAt", "startedAt"],
      route: "/branches/[id]/selected-pull-request/checks",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/branches/[id]/trace-comments",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/branches/[id]/trace-comments/[commentId]",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/branches/[id]/trace-comments/[commentId]/replies",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/branches/[id]/trace-comments/[commentId]/retry-sync",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/branches/[id]/trace-comments/[commentId]/sync-abandoned",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/branches/[id]/trace-comments/by-client-id/[clientId]",
    },
    {
      keys: [],
      route: "/branches/analytics",
    },
    {
      keys: [],
      route: "/branches/evaluation-clock",
    },
    {
      keys: [],
      route: "/branches/groups",
    },
    {
      keys: [],
      route: "/branches/list-status-ordering",
    },
    {
      keys: [],
      route: "/branches/usage",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/[commentId]",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/[commentId]/attachments",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/[commentId]/reactions/[emoji]",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/attachments/[attachmentId]",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/attachments/[attachmentId]/complete",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/attachments/drafts/[attachmentId]/complete",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/document-switch",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/threads/[threadId]",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/threads/[threadId]/code-excerpt",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/threads/[threadId]/reopen",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/threads/[threadId]/replies",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/threads/[threadId]/resolve",
    },
    {
      keys: ["createdAt", "editedAt", "expiresAt", "resolvedAt", "updatedAt"],
      route: "/comments/threads/[threadId]/retry-sync",
    },
    {
      keys: ["expiresAt"],
      route: "/desktop/provisioning-attempt",
    },
    {
      keys: ["expiresAt"],
      route: "/desktop/provisioning-attempt/[attemptId]",
    },
    {
      keys: ["createdAt", "expiresAt"],
      route: "/documents/[id]/attachments",
    },
    {
      keys: [],
      route: "/documents/[id]/attachments/[attachmentId]",
    },
    {
      keys: ["createdAt"],
      route: "/documents/[id]/attachments/images",
    },
    {
      keys: ["expiresAt"],
      route: "/documents/[id]/attachments/resolve",
    },
    {
      keys: [
        "closedAt",
        "createdAt",
        "dueDate",
        "endedAt",
        "lastActivityAt",
        "mergedAt",
        "startedAt",
        "updatedAt",
      ],
      route: "/documents/[id]/sessions",
    },
    {
      keys: [],
      route: "/documents/by-slug/[slug]",
    },
    {
      keys: ["closedAt", "mergedAt"],
      route: "/entity-tags/batch/v2",
    },
    {
      keys: ["createdAt"],
      route: "/golden-candidates",
    },
    {
      keys: ["createdAt"],
      route: "/integrations/github",
    },
    {
      keys: ["closedAt", "mergedAt"],
      route:
        "/integrations/github/issue-sync/issues/[id]/pull-requests/candidates",
    },
    {
      keys: [],
      route: "/organizations/[id]",
    },
    {
      keys: ["createdAt", "expiresAt", "updatedAt"],
      route: "/organizations/invitations",
    },
    {
      keys: ["createdAt"],
      route: "/organizations/members",
    },
    {
      keys: ["updatedAt"],
      route: "/session-mesh/insights/summary",
    },
    {
      keys: ["createdAt", "updatedAt"],
      route: "/settings/grid-preferences",
    },
    {
      keys: ["createdAt", "editedAt", "resolvedAt", "updatedAt"],
      route: "/trace-comments",
    },
  ];
