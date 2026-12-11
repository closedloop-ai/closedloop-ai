import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "../../../shared/lib/artifact-status-labels";
import {
  ArtifactType,
  seedThreads,
  type Thread,
  type ThreadMessage,
} from "../web-master-preview/inbox-v2-threads";

export const NotificationType = {
  Mention: "mention",
  ThreadReply: "thread_reply",
  SubscribedArtifactComment: "subscribed_artifact_comment",
  ReviewRequest: "review_request",
  OwnershipChange: "ownership_change",
  CollaboratorAdded: "collaborator_added",
} as const;
export type NotificationType =
  (typeof NotificationType)[keyof typeof NotificationType];

export const NotificationCategory = {
  Direct: "direct",
  Conversation: "conversation",
} as const;
export type NotificationCategory =
  (typeof NotificationCategory)[keyof typeof NotificationCategory];

export const NotificationSource = {
  Native: "native",
  External: "external",
} as const;
export type NotificationSource =
  (typeof NotificationSource)[keyof typeof NotificationSource];

export const InboxArtifactType = {
  Document: "DOCUMENT",
  Branch: "BRANCH",
  Deployment: "DEPLOYMENT",
  Session: "SESSION",
} as const;
export type InboxArtifactType =
  (typeof InboxArtifactType)[keyof typeof InboxArtifactType];

export type InboxPerson = { id: string; name: string };
export type InboxProject = { id: string; name: string };

export type InboxNotification = {
  id: string;
  type: NotificationType;
  source: NotificationSource;
  artifactType: InboxArtifactType;
  projectId: string | null;
  actorId: string;
  commentDriven: boolean;
  lastReadAt: string;
  thread: Thread;
};

export type OwnedArtifact = {
  id: string;
  title: string;
  type: InboxArtifactType;
  projectId: string | null;
  status: string;
  statusLabel: string;
  updatedAt: Date;
};

export const INBOX_VIEWER = {
  name: "Ottilie Eastwick",
  initials: "AE",
  githubLogin: "ottilieeastwick",
} as const;

export function isViewerMessage({ author }: Pick<ThreadMessage, "author">) {
  return author === INBOX_VIEWER.name || author === INBOX_VIEWER.githubLogin;
}

export const INBOX_NOTIFICATIONS_NOW = new Date("2026-11-11T15:00:00Z");

export const inboxPeople: readonly InboxPerson[] = [
  { id: "person-jordan", name: "Jordan Lee" },
  { id: "person-pascoe", name: "Pascoe Birchall" },
  { id: "person-ottilie", name: "Ottilie Eastwick" },
  { id: "person-sam", name: "Sam Chen" },
  { id: "person-alex", name: "Alex Rivera" },
  { id: "person-daveth", name: "Daveth Oakhurst" },
];

export const inboxProjects: readonly InboxProject[] = [
  { id: "project-artifacts", name: "Unified artifacts" },
  { id: "project-desktop", name: "Desktop app" },
  { id: "project-website", name: "Website refresh" },
];

const artifactTypeByThreadType: Record<ArtifactType, InboxArtifactType> = {
  [ArtifactType.Document]: InboxArtifactType.Document,
  [ArtifactType.Issue]: InboxArtifactType.Document,
  [ArtifactType.Branch]: InboxArtifactType.Branch,
  [ArtifactType.Prototype]: InboxArtifactType.Deployment,
  [ArtifactType.Session]: InboxArtifactType.Session,
};

const projectByArtifact: Record<string, string | null> = {
  "DOC-184": "project-artifacts",
  "ISS-4382": "project-artifacts",
  "ISS-2481": "project-artifacts",
  "FEA-2488": "project-artifacts",
  "SES-9F31": null,
  "BR-1284": "project-desktop",
};

const typeByThread: Record<string, NotificationType> = {
  "thread-document-1": NotificationType.ThreadReply,
  "thread-branch-1": NotificationType.SubscribedArtifactComment,
  "thread-session-1": NotificationType.Mention,
  "thread-issue-update": NotificationType.ThreadReply,
  "thread-document-2": NotificationType.SubscribedArtifactComment,
  "thread-branch-2": NotificationType.SubscribedArtifactComment,
  "thread-session-2": NotificationType.SubscribedArtifactComment,
  "thread-issue-2": NotificationType.Mention,
  "thread-document-3": NotificationType.SubscribedArtifactComment,
  "thread-branch-3": NotificationType.ThreadReply,
};

const eventThreads: readonly (Thread & { type: NotificationType })[] = [
  {
    id: "event-ownership-change",
    type: NotificationType.OwnershipChange,
    previewKey: "ISS-4382",
    artifactId: "ISS-4382",
    artifactTitle: "Make documents a first-class artifact",
    artifactType: ArtifactType.Issue,
    anchor: "Issue",
    anchorDetail: "Owner",
    author: "Daveth Oakhurst",
    initials: "DO",
    body: "Made you the owner of this issue.",
    time: "3h",
    createdAt: "2026-11-11T12:00:00Z",
    sort: 5.5,
    reasons: [],
    unread: true,
    resolved: false,
    href: "/p/web-master/issues-v2/ISS-4382?tab=artifact",
    replies: [],
  },
];

const lastReadAtByThread: Record<string, string> = {
  "thread-document-1": "2026-11-11T14:53:00Z",
  "thread-branch-1": "2026-11-11T14:40:00Z",
};

function defaultLastReadAt(unread: boolean): string {
  return unread ? NEVER_READ : INBOX_NOTIFICATIONS_NOW.toISOString();
}

const NEVER_READ = new Date(0).toISOString();

const extraRepliesByThread: Record<string, readonly ThreadMessage[]> = {
  "thread-branch-1": [
    {
      author: "Sam Chen",
      initials: "SC",
      body: "Unchanged default works for me. What bound are you thinking?",
      time: "40 min",
      createdAt: "2026-11-11T14:20:00Z",
    },
    {
      author: "Alex Rivera",
      initials: "AR",
      body: "500 rows per batch. The heap stayed flat at that size in the last profiling run.",
      time: "37 min",
      createdAt: "2026-11-11T14:23:00Z",
    },
    {
      author: "Daveth Oakhurst",
      initials: "DO",
      body: "Should the bound be configurable? The staging seed is a lot larger than local.",
      time: "34 min",
      createdAt: "2026-11-11T14:26:00Z",
    },
    {
      author: "Alex Rivera",
      initials: "AR",
      body: "I can read it from the seed config and fall back to 500.",
      time: "31 min",
      createdAt: "2026-11-11T14:29:00Z",
    },
    {
      author: "Sam Chen",
      initials: "SC",
      body: "Please log the batch size once at start so we can see it in the run output.",
      time: "29 min",
      createdAt: "2026-11-11T14:31:00Z",
    },
    {
      author: "Jordan Lee",
      initials: "JL",
      body: "Does this change the order rows are written in? The fixtures test depends on it.",
      time: "26 min",
      createdAt: "2026-11-11T14:34:00Z",
    },
    {
      author: "Alex Rivera",
      initials: "AR",
      body: "No, batches keep the source order. I will add a test that pins it.",
      time: "23 min",
      createdAt: "2026-11-11T14:37:00Z",
    },
    {
      author: "Alex Rivera",
      initials: "AR",
      body: "Pushed the bounded batch size with the config fallback and the order test.",
      time: "15 min",
      createdAt: "2026-11-11T14:45:00Z",
    },
    {
      author: "Sam Chen",
      initials: "SC",
      body: "Ran it against the staging seed. Peak heap is down by about a third.",
      time: "9 min",
      createdAt: "2026-11-11T14:51:00Z",
    },
    {
      author: "Daveth Oakhurst",
      initials: "DO",
      body: "Looks good to me. Can you resolve this once CI is green?",
      time: "4 min",
      createdAt: "2026-11-11T14:56:00Z",
    },
  ],
  "thread-branch-2": [
    {
      author: INBOX_VIEWER.githubLogin,
      initials: INBOX_VIEWER.initials,
      body: "Agreed. Switched it to the generator's limit constant.",
      time: "2d",
      createdAt: "2026-11-09T10:00:00Z",
    },
  ],
};

const readIds: readonly string[] = ["thread-branch-2"];

const resolvedIds: readonly string[] = ["thread-branch-2"];

export const inboxNotificationsPersonalState = {
  archivedIds: ["thread-session-1", "thread-branch-3"],
  bookmarkedIds: ["thread-issue-update", "thread-document-2"],
} as const;

export const inboxNotificationsMentionsOnlyArtifactIds: readonly string[] = [
  "ISS-2481",
];

export function personIdByName(name: string): string {
  const displayName = isViewerMessage({ author: name })
    ? INBOX_VIEWER.name
    : name;
  return (
    inboxPeople.find((person) => person.name === displayName)?.id ??
    "person-unknown"
  );
}

function toNotification(
  thread: Thread,
  type: NotificationType,
  commentDriven: boolean
): InboxNotification {
  const rename = artifactRenames[thread.artifactId];
  const replies = [
    ...thread.replies,
    ...(extraRepliesByThread[thread.id] ?? []),
  ];
  const unread = readIds.includes(thread.id) ? false : thread.unread;
  return {
    id: thread.id,
    type,
    source: thread.synced
      ? NotificationSource.External
      : NotificationSource.Native,
    artifactType: artifactTypeByThreadType[thread.artifactType],
    projectId:
      projectByArtifact[rename?.artifactId ?? thread.artifactId] ?? null,
    actorId: personIdByName(replies.at(-1)?.author ?? thread.author),
    commentDriven,
    lastReadAt: lastReadAtByThread[thread.id] ?? defaultLastReadAt(unread),
    thread: {
      ...thread,
      replies,
      ...(rename && {
        artifactId: rename.artifactId,
        href: thread.href.replace(
          `/${thread.artifactId}?`,
          `/${rename.routeKey}?`
        ),
      }),
      resolved: thread.resolved || resolvedIds.includes(thread.id),
      unread,
    },
  };
}

const artifactRenames: Record<
  string,
  { artifactId: string; routeKey: string }
> = {
  "FEA-2481": { artifactId: "ISS-2481", routeKey: "artifact-1" },
};

export const inboxNotifications: readonly InboxNotification[] = [
  ...seedThreads
    .filter((thread) => thread.id in typeByThread)
    .map((thread) => toNotification(thread, typeByThread[thread.id], true)),
  ...eventThreads.map(({ type, ...thread }) =>
    toNotification(thread, type, false)
  ),
];

function daysAgo(days: number): Date {
  return new Date(INBOX_NOTIFICATIONS_NOW.getTime() - days * 86_400_000);
}

export const ownedArtifacts: readonly OwnedArtifact[] = [
  {
    id: "ISS-4382",
    title: "Make documents a first-class artifact",
    type: InboxArtifactType.Document,
    projectId: "project-artifacts",
    status: IssueStatus.InProgress,
    statusLabel: ISSUE_STATUS_LABELS[IssueStatus.InProgress],
    updatedAt: daysAgo(0.1),
  },
  {
    id: "BR-1284",
    title: "agent/synthetic-seed-generator",
    type: InboxArtifactType.Branch,
    projectId: "project-desktop",
    status: "Open",
    statusLabel: "Open",
    updatedAt: daysAgo(1),
  },
  {
    id: "SES-9F31",
    title: "closedloop-electron",
    type: InboxArtifactType.Session,
    projectId: null,
    status: SESSION_STATUS.ACTIVE,
    statusLabel: SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
    updatedAt: daysAgo(1.5),
  },
  {
    id: "ISS-2481",
    title: "Unified artifact experience",
    type: InboxArtifactType.Document,
    projectId: "project-artifacts",
    status: IssueStatus.Todo,
    statusLabel: ISSUE_STATUS_LABELS[IssueStatus.Todo],
    updatedAt: daysAgo(4),
  },
  {
    id: "DOC-171",
    title: "Inbox notification model",
    type: InboxArtifactType.Document,
    projectId: "project-artifacts",
    status: DocumentStatus.InReview,
    statusLabel: DOCUMENT_STATUS_LABELS[DocumentStatus.InReview],
    updatedAt: daysAgo(6),
  },
  {
    id: "SES-8A02",
    title: "closedloop-ai",
    type: InboxArtifactType.Session,
    projectId: "project-desktop",
    status: SESSION_STATUS.INACTIVE,
    statusLabel: SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE],
    updatedAt: daysAgo(9),
  },
];
