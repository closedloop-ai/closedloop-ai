import {
  ArtifactType,
  seedThreads,
  type Thread,
} from "../web-master-preview/inbox-v2-threads";

export const NotificationReason = {
  Mention: "mention",
  ThreadReply: "thread_reply",
  OwnedArtifactComment: "owned_artifact_comment",
  ReviewRequest: "review_request",
  Assignment: "assignment",
  AgentQuestion: "agent_question",
  AddedAsCollaborator: "added_as_collaborator",
} as const;
export type NotificationReason =
  (typeof NotificationReason)[keyof typeof NotificationReason];

export const notificationReasonLabels: Record<NotificationReason, string> = {
  [NotificationReason.Mention]: "Mentions",
  [NotificationReason.ThreadReply]: "Thread replies",
  [NotificationReason.OwnedArtifactComment]: "Comments on my artifacts",
  [NotificationReason.ReviewRequest]: "Review requests",
  [NotificationReason.Assignment]: "Assignments",
  [NotificationReason.AgentQuestion]: "Agent questions",
  [NotificationReason.AddedAsCollaborator]: "Added as collaborator",
};

export type InboxProject = { id: string; name: string };

export const inboxProjects: readonly InboxProject[] = [
  { id: "project-artifacts", name: "Unified artifacts" },
  { id: "project-desktop", name: "Desktop app" },
  { id: "project-website", name: "Website refresh" },
];

export type InboxNotification = {
  id: string;
  projectId: string;
  reason: NotificationReason;
  thread: Thread;
};

export type InboxActivityItem = {
  id: string;
  actor: string;
  initials: string;
  action: string;
  artifactId: string;
  artifactTitle: string;
  artifactType: ArtifactType;
  projectId: string;
  createdAt: Date;
};

export const INBOX_DESIGN_NOW = new Date("2026-11-06T15:00:00Z");

const projectByArtifact: Record<string, string> = {
  "DOC-184": "project-artifacts",
  "ISS-4382": "project-artifacts",
  "FEA-2481": "project-artifacts",
  "FEA-2488": "project-artifacts",
  "SES-9F31": "project-desktop",
  "BR-1284": "project-desktop",
  "PRT-108": "project-website",
};

const reasonByThread: Record<string, NotificationReason> = {
  "thread-document-1": NotificationReason.Mention,
  "thread-branch-1": NotificationReason.OwnedArtifactComment,
  "thread-session-1": NotificationReason.Mention,
  "thread-prototype-1": NotificationReason.OwnedArtifactComment,
  "thread-issue-update": NotificationReason.ThreadReply,
  "thread-document-2": NotificationReason.OwnedArtifactComment,
  "thread-branch-2": NotificationReason.Mention,
  "thread-prototype-2": NotificationReason.OwnedArtifactComment,
  "thread-session-2": NotificationReason.OwnedArtifactComment,
  "thread-issue-2": NotificationReason.ThreadReply,
  "thread-document-3": NotificationReason.OwnedArtifactComment,
  "thread-prototype-3": NotificationReason.OwnedArtifactComment,
  "thread-branch-3": NotificationReason.ReviewRequest,
};

const addedThreads: readonly (Thread & { reason: NotificationReason })[] = [
  {
    id: "thread-agent-question",
    reason: NotificationReason.AgentQuestion,
    previewKey: "ses_9f31",
    previewTraceRow: 6,
    artifactId: "SES-9F31",
    artifactTitle: "closedloop-electron",
    artifactType: ArtifactType.Session,
    anchor: "Session turn",
    anchorDetail: "Agent turn · 10:41 AM",
    author: "Session agent",
    initials: "SA",
    body: "Should the retry limit apply per branch or per session? I paused the run until you choose.",
    time: "4 min",
    sort: 9,
    reasons: [],
    unread: true,
    resolved: false,
    href: "/p/web-master/sessions/ses_9f31?tab=sessions&traceRow=6&comments=open",
    replies: [],
  },
  {
    id: "thread-review-request",
    reason: NotificationReason.ReviewRequest,
    previewKey: "DOC-184",
    artifactId: "DOC-184",
    artifactTitle: "Artifact interaction principles",
    artifactType: ArtifactType.Document,
    anchor: "Document",
    anchorDetail: "Version 4",
    author: "Jordan Lee",
    initials: "JL",
    body: "Requested your review on version 4.",
    time: "25 min",
    sort: 7.5,
    reasons: [],
    unread: true,
    resolved: false,
    href: "/p/web-master/documents/artifact-2?tab=artifact",
    replies: [],
  },
  {
    id: "thread-assignment",
    reason: NotificationReason.Assignment,
    previewKey: "ISS-4382",
    artifactId: "ISS-4382",
    artifactTitle: "Make documents a first-class artifact",
    artifactType: ArtifactType.Issue,
    anchor: "Issue",
    anchorDetail: "Assignee",
    author: "Daveth Oakhurst",
    initials: "DO",
    body: "Assigned this issue to you.",
    time: "3h",
    sort: 5.5,
    reasons: [],
    unread: true,
    resolved: false,
    href: "/p/web-master/issues-v2/ISS-4382?tab=artifact",
    replies: [],
  },
  {
    id: "thread-collaborator",
    reason: NotificationReason.AddedAsCollaborator,
    previewKey: "branches-v2",
    artifactId: "PRT-108",
    artifactTitle: "Hello world app",
    artifactType: ArtifactType.Prototype,
    anchor: "Prototype",
    anchorDetail: "Collaborators",
    author: "Pascoe Birchall",
    initials: "PB",
    body: "Added you as a collaborator.",
    time: "yesterday",
    sort: 5.2,
    reasons: [],
    unread: false,
    resolved: false,
    href: "/p/web-master/prototypes?artifact=branches-v2&tab=artifact",
    replies: [],
  },
];

const readThreadIds: readonly string[] = ["thread-branch-2"];

function toNotification(
  thread: Thread,
  reason: NotificationReason
): InboxNotification {
  return {
    id: thread.id,
    projectId: projectByArtifact[thread.artifactId] ?? "project-artifacts",
    reason,
    thread: readThreadIds.includes(thread.id)
      ? { ...thread, unread: false }
      : thread,
  };
}

export const inboxDesignPersonalState = {
  archivedIds: ["thread-session-1", "thread-prototype-3"],
  bookmarkedIds: ["thread-document-1", "thread-prototype-1"],
} as const;

export const inboxDesignNotifications: readonly InboxNotification[] = [
  ...seedThreads
    .filter((thread) => thread.id in reasonByThread)
    .map((thread) => toNotification(thread, reasonByThread[thread.id])),
  ...addedThreads.map(({ reason, ...thread }) =>
    toNotification(thread, reason)
  ),
];

function minutesAgo(minutes: number): Date {
  return new Date(INBOX_DESIGN_NOW.getTime() - minutes * 60_000);
}

export const inboxDesignActivity: readonly InboxActivityItem[] = [
  {
    id: "activity-status",
    actor: "Sam Chen",
    initials: "SC",
    action: "changed the status to In Review",
    artifactId: "ISS-4382",
    artifactTitle: "Make documents a first-class artifact",
    artifactType: ArtifactType.Issue,
    projectId: "project-artifacts",
    createdAt: minutesAgo(20),
  },
  {
    id: "activity-merge",
    actor: "Alex Rivera",
    initials: "AR",
    action: "merged the pull request",
    artifactId: "BR-1284",
    artifactTitle: "agent/synthetic-seed-generator",
    artifactType: ArtifactType.Branch,
    projectId: "project-desktop",
    createdAt: minutesAgo(65),
  },
  {
    id: "activity-version",
    actor: "Jordan Lee",
    initials: "JL",
    action: "published version 4",
    artifactId: "DOC-184",
    artifactTitle: "Artifact interaction principles",
    artifactType: ArtifactType.Document,
    projectId: "project-artifacts",
    createdAt: minutesAgo(180),
  },
  {
    id: "activity-priority",
    actor: "Pascoe Birchall",
    initials: "PB",
    action: "changed the priority to High",
    artifactId: "FEA-2481",
    artifactTitle: "Unified artifact experience",
    artifactType: ArtifactType.Issue,
    projectId: "project-artifacts",
    createdAt: minutesAgo(60 * 26),
  },
  {
    id: "activity-resolved",
    actor: "Daveth Oakhurst",
    initials: "DO",
    action: "resolved a comment thread",
    artifactId: "FEA-2488",
    artifactTitle: "Unify artifact comments",
    artifactType: ArtifactType.Issue,
    projectId: "project-artifacts",
    createdAt: minutesAgo(60 * 24 * 5),
  },
];
