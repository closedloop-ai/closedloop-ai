import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CommentSurface,
  CommentTargetType,
  TRACE_COMMENT_METADATA_KIND,
  TRACE_COMMENT_SCHEMA_VERSION,
} from "@repo/api/src/types/comment";
import { DocumentType } from "@repo/api/src/types/document";
import {
  NOTIFICATION_POLICY,
  NotificationActorKind,
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import { CommentBodyFormat, type Prisma, ThreadSource } from "@repo/database";
import { extractBodyMentions, textBody } from "@/app/comments/mention-body";
import type { VibeSeedContext } from "../stage";

const THREAD_ROW_COUNT = 14;
const THREADLESS_ROW_COUNT = 2;
const SNIPPET_LENGTH = 140;
const THREADLESS_TYPES = [
  NotificationType.ReviewRequest,
  NotificationType.OwnershipChange,
] as const;
const INBOX_ARTIFACT_TYPES = [
  ArtifactType.Document,
  ArtifactType.Branch,
  ArtifactType.Session,
];

export async function seedFirstPartyNotifications(
  context: VibeSeedContext
): Promise<void> {
  const { prisma, organizationId, userId } = context;
  const threads = await prisma.commentThread.findMany({
    where: {
      organizationId,
      OR: [
        { source: ThreadSource.LIVEBLOCKS },
        {
          source: ThreadSource.NATIVE,
          metadata: { path: ["kind"], equals: TRACE_COMMENT_METADATA_KIND },
        },
      ],
      artifact: {
        type: { in: INBOX_ARTIFACT_TYPES },
        OR: [{ subtype: null }, { subtype: { not: DocumentType.Template } }],
      },
      comments: { some: { authorId: { not: userId }, deletedAt: null } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    take: THREAD_ROW_COUNT,
    select: {
      id: true,
      artifact: { select: { id: true, type: true, projectId: true } },
      comments: {
        where: { authorId: { not: userId }, deletedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 1,
        select: {
          id: true,
          authorId: true,
          plainText: true,
          body: true,
          createdAt: true,
        },
      },
    },
  });
  const rows = threads.flatMap((thread, index) => {
    const comment = thread.comments[0];
    if (!comment) {
      return [];
    }
    const type = mentionOrConversationType(
      extractBodyMentions(comment.body).includes(userId),
      index
    );
    return [
      {
        organizationId,
        recipientId: userId,
        type,
        category: NOTIFICATION_POLICY[type].category,
        source: NotificationSource.Native,
        artifactId: thread.artifact.id,
        artifactType: thread.artifact.type,
        projectId: thread.artifact.projectId,
        threadId: thread.id,
        commentId: comment.id,
        actorId: comment.authorId,
        actorKind: NotificationActorKind.User,
        payload: {
          snippet: (comment.plainText ?? "").slice(0, SNIPPET_LENGTH),
        },
        readAt: index % 3 === 2 ? comment.createdAt : null,
        archivedAt: index === THREAD_ROW_COUNT - 1 ? comment.createdAt : null,
        bookmarkedAt: index % 5 === 1 ? comment.createdAt : null,
        createdAt: comment.createdAt,
        lastActivityAt: comment.createdAt,
      },
    ];
  });
  const artifacts = await prisma.artifact.findMany({
    where: {
      organizationId,
      type: ArtifactType.Document,
      slug: { not: null },
      subtype: { not: DocumentType.Template },
    },
    orderBy: [{ slug: "asc" }, { id: "asc" }],
    take: THREADLESS_ROW_COUNT,
    select: { id: true, type: true, projectId: true, createdAt: true },
  });
  const threadless = artifacts.map((artifact, index) => {
    const type = THREADLESS_TYPES[index % THREADLESS_TYPES.length];
    return {
      organizationId,
      recipientId: userId,
      type,
      category: NOTIFICATION_POLICY[type].category,
      source: NotificationSource.Native,
      artifactId: artifact.id,
      artifactType: artifact.type,
      projectId: artifact.projectId,
      actorKind: NotificationActorKind.User,
      payload: {},
      createdAt: artifact.createdAt,
      lastActivityAt: artifact.createdAt,
    };
  });
  const written = await prisma.notification.createMany({
    data: [...rows, ...threadless],
    skipDuplicates: true,
  });
  const busy = await seedBusyArtifacts(context);
  const otherTypes = await seedOtherArtifactTypes(context);
  context.log(
    `first-party-notifications: ${written.count} row(s), ${otherTypes} for branches, sessions and deployments, ${busy} on artifacts with several threads`
  );
}

function mentionOrConversationType(mentionsPerson: boolean, index: number) {
  if (mentionsPerson) {
    return NotificationType.Mention;
  }
  return index % 2 === 0
    ? NotificationType.ThreadReply
    : NotificationType.SubscribedArtifactComment;
}

const OTHER_TYPE_ROW_COUNT = 3;
const THREAD_TYPES = [ArtifactType.Branch, ArtifactType.Session] as const;
const OTHER_TYPES = [
  ArtifactType.Branch,
  ArtifactType.Session,
  ArtifactType.Deployment,
] as const;
const OTHER_TYPE_THREADLESS = [
  NotificationType.ReviewRequest,
  NotificationType.OwnershipChange,
  NotificationType.CollaboratorAdded,
] as const;
const HOUR_MS = 3_600_000;

async function seedOtherArtifactTypes(
  context: VibeSeedContext
): Promise<number> {
  const { prisma, organizationId, userId } = context;
  const teammates = await prisma.user.findMany({
    where: { organizationId, id: { not: userId } },
    orderBy: { id: "asc" },
    take: 2,
    select: { id: true },
  });
  const [author, replier = author] = teammates;
  if (!author) {
    return 0;
  }
  const data: Prisma.NotificationCreateManyInput[] = [];
  let singleRowThreads = 0;
  for (const type of OTHER_TYPES) {
    const artifacts = await prisma.artifact.findMany({
      where: {
        organizationId,
        type,
        ...(type === ArtifactType.Branch
          ? { id: { in: await branchIdsWithPullRequests(context) } }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: OTHER_TYPE_ROW_COUNT,
      select: { id: true, type: true, projectId: true, createdAt: true },
    });
    for (const [index, artifact] of artifacts.entries()) {
      const threaded =
        index === 0 && (THREAD_TYPES as readonly string[]).includes(type);
      const conversation =
        BUSY_CONVERSATIONS[SINGLE_ROW_CONVERSATION_OFFSET + singleRowThreads];
      const row = threaded
        ? await threadedRow(context, artifact, author.id, replier.id, {
            slot: 0,
            rootText: conversation.root,
            replies: conversation.replies,
            type: NotificationType.SubscribedArtifactComment,
          })
        : null;
      if (threaded) {
        singleRowThreads += 1;
      }
      data.push(row ?? threadlessRow(context, artifact, author.id, index));
    }
  }
  const written = await prisma.notification.createMany({
    data,
    skipDuplicates: true,
  });
  return written.count;
}

async function branchIdsWithPullRequests(
  context: VibeSeedContext
): Promise<string[]> {
  const grouped = await context.prisma.pullRequestDetail.groupBy({
    by: ["branchArtifactId"],
    where: { organizationId: context.organizationId },
  });
  return grouped.map((entry) => entry.branchArtifactId);
}

const THREAD_TARGETS = {
  [ArtifactType.Document]: {
    targetType: CommentTargetType.Document,
    surface: CommentSurface.DocumentDetail,
  },
  [ArtifactType.Branch]: {
    targetType: CommentTargetType.Branch,
    surface: CommentSurface.BranchDetail,
  },
  [ArtifactType.Session]: {
    targetType: CommentTargetType.Session,
    surface: CommentSurface.SessionDetail,
  },
} as const;

function threadMetadata(type: ArtifactType): Prisma.InputJsonObject {
  const target = THREAD_TARGETS[type as keyof typeof THREAD_TARGETS];
  return {
    kind: TRACE_COMMENT_METADATA_KIND,
    schemaVersion: TRACE_COMMENT_SCHEMA_VERSION,
    targetType: target.targetType,
    surface: target.surface,
  };
}

type ThreadOptions = {
  slot: number;
  rootText: string;
  replies: readonly string[];
  type: NotificationType;
};

type SeedArtifact = {
  id: string;
  type: ArtifactType;
  projectId: string | null;
  createdAt: Date;
};

function threadlessRow(
  context: VibeSeedContext,
  artifact: SeedArtifact,
  actorId: string,
  index: number
) {
  const type = OTHER_TYPE_THREADLESS[index % OTHER_TYPE_THREADLESS.length];
  return {
    organizationId: context.organizationId,
    recipientId: context.userId,
    type,
    category: NOTIFICATION_POLICY[type].category,
    source: NotificationSource.Native,
    artifactId: artifact.id,
    artifactType: artifact.type,
    projectId: artifact.projectId,
    actorId,
    actorKind: NotificationActorKind.User,
    payload: {},
    createdAt: artifact.createdAt,
    lastActivityAt: artifact.createdAt,
  };
}

async function threadedRow(
  context: VibeSeedContext,
  artifact: SeedArtifact,
  authorId: string,
  replierId: string,
  options: ThreadOptions
) {
  const { prisma, organizationId, userId } = context;
  const mentionName =
    options.type === NotificationType.Mention
      ? await personName(context)
      : null;
  const existing = await prisma.commentThread.count({
    where: { organizationId, artifactId: artifact.id, createdById: authorId },
  });
  if (existing > options.slot) {
    return null;
  }
  const rootAt = new Date(Date.now() - HOUR_MS * (6 + options.slot * 5));
  const thread = await prisma.commentThread.create({
    data: {
      organizationId,
      artifactId: artifact.id,
      createdById: authorId,
      createdAt: rootAt,
      metadata: threadMetadata(artifact.type),
    },
    select: { id: true },
  });
  const root = await prisma.comment.create({
    data: commentData(thread.id, authorId, options.rootText, rootAt),
    select: { id: true },
  });
  let reply = root;
  let replyAt = rootAt;
  let lastText = options.rootText;
  for (const [index, text] of options.replies.entries()) {
    replyAt = new Date(rootAt.getTime() + HOUR_MS * (index + 1));
    const isLast = index === options.replies.length - 1;
    const mention =
      isLast && mentionName ? { userId, name: mentionName } : undefined;
    lastText = mention ? `@${mention.name} ${text}` : text;
    reply = await prisma.comment.create({
      data: {
        ...commentData(
          thread.id,
          index % 2 === 0 ? replierId : authorId,
          text,
          replyAt,
          mention
        ),
        parentCommentId: root.id,
      },
      select: { id: true },
    });
  }
  return {
    organizationId,
    recipientId: userId,
    type: options.type,
    category: NOTIFICATION_POLICY[options.type].category,
    source: NotificationSource.Native,
    artifactId: artifact.id,
    artifactType: artifact.type,
    projectId: artifact.projectId,
    threadId: thread.id,
    commentId: reply.id,
    actorId: replierId,
    actorKind: NotificationActorKind.User,
    payload: { snippet: lastText },
    createdAt: replyAt,
    lastActivityAt: replyAt,
  };
}

async function personName(context: VibeSeedContext): Promise<string> {
  const person = await context.prisma.user.findUnique({
    where: { id: context.userId },
    select: { firstName: true, lastName: true },
  });
  return [person?.firstName, person?.lastName].filter(Boolean).join(" ");
}

type SeedMention = { userId: string; name: string };

function commentData(
  threadId: string,
  authorId: string,
  text: string,
  at: Date,
  mention?: SeedMention
) {
  const written = mention ? `@${mention.name} ${text}` : text;
  return {
    threadId,
    authorId,
    bodyFormat: CommentBodyFormat.RICH_V1,
    body: mention
      ? textBody(
          written,
          [mention.userId],
          [{ userId: mention.userId, start: 0, end: mention.name.length + 1 }]
        )
      : textBody(written),
    plainText: written,
    createdAt: at,
    updatedAt: at,
  };
}

const BUSY_THREADS_PER_ARTIFACT = 3;
const BUSY_THREAD_TYPES = [
  NotificationType.Mention,
  NotificationType.ThreadReply,
  NotificationType.SubscribedArtifactComment,
] as const;
const BUSY_CONVERSATIONS = [
  {
    root: "Should this section call out the migration order?",
    replies: [
      "Yes, the backfill has to run before the index.",
      "Added a note above the steps.",
      "Thanks, that reads clearly now.",
    ],
  },
  {
    root: "The second example reads differently from the first.",
    replies: [
      "They use different units, I will line them up.",
      "Switched both to milliseconds.",
      "Better, resolving on my side.",
    ],
  },
  {
    root: "Is the owner for the follow-up decided yet?",
    replies: [
      "Not yet, I will ask in standup.",
      "Platform will take it.",
      "Great, assigning it now.",
    ],
  },
  {
    root: "Can we drop the legacy path in this change?",
    replies: [
      "Not until the desktop builds catch up.",
      "Then keep it behind the shim for now.",
      "Agreed, tracking removal separately.",
    ],
  },
  {
    root: "The retry count looks too high to me.",
    replies: [
      "It was tuned for the slow region.",
      "Could it be per-region instead?",
      "Yes, I will make it configurable.",
    ],
  },
  {
    root: "Do we have a rollback plan for this?",
    replies: [
      "Revert plus the down migration.",
      "Has the down migration been tried?",
      "Ran it on staging, it is clean.",
    ],
  },
  {
    root: "This heading no longer matches the table below.",
    replies: [
      "Renamed the table to match.",
      "Looks consistent now.",
      "Thanks for catching it.",
    ],
  },
  {
    root: "Who signs off on the pricing wording?",
    replies: [
      "Finance reviews anything with numbers.",
      "I will send them the draft today.",
      "Perfect, link it here when sent.",
    ],
  },
  {
    root: "Is this test flaky or actually failing?",
    replies: [
      "Flaky, it races the fixture setup.",
      "Can we await the fixture explicitly?",
      "Done, it has passed ten runs in a row.",
    ],
  },
  {
    root: "Can this wait until after the release?",
    replies: [
      "The customer is blocked on it.",
      "Then it should ship in this one.",
      "Okay, bumping its priority.",
    ],
  },
  {
    root: "The error message here is not actionable.",
    replies: [
      "What would you want it to say?",
      "Name the file and the failing step.",
      "Updated, take another look.",
    ],
  },
  {
    root: "Are we sure about the default timeout?",
    replies: [
      "Thirty seconds matches the gateway.",
      "The proxy cuts off at twenty.",
      "Lowered it to eighteen to be safe.",
    ],
  },
  {
    root: "Should we split this into two reviews?",
    replies: [
      "The data change is independent, yes.",
      "I will move it to its own branch.",
      "Moved, the diff is much smaller.",
    ],
  },
  {
    root: "Where does this number come from?",
    replies: [
      "The weekly export, column four.",
      "Please cite it in the footnote.",
      "Added the source and the date.",
    ],
  },
  {
    root: "This section repeats the overview.",
    replies: [
      "Fair, I will cut the second paragraph.",
      "Keep the diagram though.",
      "Kept it, trimmed the rest.",
    ],
  },
  {
    root: "Does this work with the desktop build?",
    replies: [
      "Checked on the latest installed build.",
      "What about the previous one?",
      "It degrades to the old behavior.",
    ],
  },
  {
    root: "Can we add a screenshot of the new state?",
    replies: [
      "Sure, which viewport?",
      "Desktop width is enough.",
      "Attached it below the steps.",
    ],
  },
  {
    root: "Is the cache key stable across orgs?",
    replies: [
      "It includes the organization id.",
      "Add a test that pins that.",
      "Added, it fails without the id.",
    ],
  },
  {
    root: "Please double check the date range.",
    replies: [
      "It is inclusive of the end date.",
      "The summary says exclusive.",
      "Fixed the summary wording.",
    ],
  },
  {
    root: "I think this approach is over-engineered.",
    replies: [
      "What would you simplify first?",
      "Drop the second queue.",
      "Removed it, one queue is enough.",
    ],
  },
  {
    root: "Is this covered by an existing ticket?",
    replies: [
      "There is an older one, I will link it.",
      "Close the duplicate then.",
      "Closed and cross-linked both.",
    ],
  },
  {
    root: "Can you confirm this is ready before it goes out?",
    replies: [
      "Checked it on my side, the numbers match.",
      "Then I will schedule it for the morning.",
    ],
  },
  {
    root: "Did anyone look at the failing check yet?",
    replies: [
      "It is the same timeout as last week.",
      "Rerunning it with the larger runner.",
    ],
  },
] as const;

const SINGLE_ROW_CONVERSATION_OFFSET = 21;

const BUSY_ARTIFACTS = [
  { type: ArtifactType.Document, count: 3 },
  { type: ArtifactType.Branch, count: 2 },
  { type: ArtifactType.Session, count: 2 },
] as const;

async function seedBusyArtifacts(context: VibeSeedContext): Promise<number> {
  const { prisma, organizationId, userId } = context;
  const teammates = await prisma.user.findMany({
    where: { organizationId, id: { not: userId } },
    orderBy: { id: "asc" },
    take: 2,
    select: { id: true },
  });
  const [author, replier = author] = teammates;
  if (!author) {
    return 0;
  }
  const data: Prisma.NotificationCreateManyInput[] = [];
  const branchesWithPullRequests = await branchIdsWithPullRequests(context);
  let conversationIndex = 0;
  for (const { type, count } of BUSY_ARTIFACTS) {
    const artifacts = await prisma.artifact.findMany({
      where: busyArtifactWhere(organizationId, type, branchesWithPullRequests),
      orderBy: [{ slug: "asc" }, { createdAt: "desc" }, { id: "asc" }],
      take: count,
      select: { id: true, type: true, projectId: true, createdAt: true },
    });
    for (const artifact of artifacts) {
      conversationIndex += BUSY_THREADS_PER_ARTIFACT;
      for (let slot = 0; slot < BUSY_THREADS_PER_ARTIFACT; slot += 1) {
        const conversation =
          BUSY_CONVERSATIONS[
            (conversationIndex - BUSY_THREADS_PER_ARTIFACT + slot) %
              BUSY_CONVERSATIONS.length
          ];
        const row = await threadedRow(
          context,
          artifact,
          author.id,
          replier.id,
          {
            slot,
            rootText: conversation.root,
            type: BUSY_THREAD_TYPES[slot % BUSY_THREAD_TYPES.length],
            replies:
              slot === 0
                ? conversation.replies
                : conversation.replies.slice(0, 2),
          }
        );
        if (row) {
          data.push(row);
        }
      }
    }
  }
  const written = await prisma.notification.createMany({
    data,
    skipDuplicates: true,
  });
  return written.count;
}

function busyArtifactWhere(
  organizationId: string,
  type: ArtifactType,
  branchesWithPullRequests: readonly string[]
): Prisma.ArtifactWhereInput {
  if (type === ArtifactType.Document) {
    return {
      organizationId,
      type,
      slug: { not: null },
      subtype: { not: DocumentType.Template },
    };
  }
  if (type === ArtifactType.Branch) {
    return { organizationId, type, id: { in: [...branchesWithPullRequests] } };
  }
  return { organizationId, type };
}
