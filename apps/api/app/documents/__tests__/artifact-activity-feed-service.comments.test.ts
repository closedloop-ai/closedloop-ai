import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import { ActivityFeedItemSource } from "@repo/api/src/types/artifact-activity-feed";
import {
  CommentSurface,
  CommentTargetType,
  ThreadSource,
  ThreadStatus,
  TRACE_COMMENT_METADATA_KIND,
  TRACE_COMMENT_SCHEMA_VERSION,
} from "@repo/api/src/types/comment";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  Prisma: { JsonNull: "JsonNull", DbNull: "DbNull" },
  LinkType: { PRODUCES: "PRODUCES" },
  withDb: vi.fn(),
}));

import { withDb } from "@repo/database";
import { artifactActivityFeedService } from "../artifact-activity-feed-service";

const ORG = "org-1";
const DOCUMENT = "document-1";

type KeysetArm = { createdAt: Date | { lt: Date }; id?: { lt: string } };
type Keyset = { OR?: KeysetArm[]; createdAt?: { lt: Date } };
type ScopedWhere = {
  organizationId: string;
  artifactId: string;
  AND?: Keyset[];
};

type ScopedRow = {
  id: string;
  organizationId: string;
  artifactId: string;
  createdAt: Date;
  source?: ThreadSource;
  metadata?: unknown;
};

const threadQuery = vi.fn();

function mockDocumentFeed(input: {
  events: readonly ScopedRow[];
  threads: readonly ScopedRow[];
}) {
  const inScope = (row: ScopedRow, where: ScopedWhere) =>
    row.organizationId === where.organizationId &&
    row.artifactId === where.artifactId &&
    afterKeyset(row, where.AND?.[0]);
  threadQuery.mockImplementation(
    ({ where, take }: { where: ScopedWhere; take: number }) =>
      input.threads
        .filter((thread) => inScope(thread, where))
        .map((thread) => ({
          id: thread.id,
          createdById: "user-1",
          source: thread.source ?? ThreadSource.Native,
          status: ThreadStatus.Open,
          metadata: thread.metadata ?? null,
          createdAt: thread.createdAt,
          comments: [{ authorId: "user-1", githubProjection: null }],
        }))
        .slice(0, take)
  );
  vi.mocked(withDb).mockImplementation(async (fn) =>
    fn({
      artifactActivityEvent: {
        findMany: ({ where, take }: { where: ScopedWhere; take: number }) =>
          input.events
            .filter((event) => inScope(event, where))
            .map((event) => ({
              id: event.id,
              action: ArtifactActivityAction.FieldChange,
              actorType: ArtifactActivityActorType.User,
              actorId: "user-1",
              before: null,
              after: null,
              createdAt: event.createdAt,
            }))
            .slice(0, take),
      },
      artifact: { findFirst: () => null },
      documentVersion: { findMany: () => [] },
      artifactLink: { findMany: () => [] },
      commentThread: { findMany: threadQuery },
    } as never)
  );
}

function afterKeyset(
  row: { createdAt: Date; id: string },
  keyset: Keyset | undefined
): boolean {
  if (!keyset) {
    return true;
  }
  const arms: KeysetArm[] =
    keyset.OR ?? (keyset.createdAt ? [{ createdAt: keyset.createdAt }] : []);
  return arms.length === 0 || arms.some((arm) => matchesArm(row, arm));
}

function matchesArm(
  row: { createdAt: Date; id: string },
  arm: KeysetArm
): boolean {
  const onTime =
    arm.createdAt instanceof Date
      ? row.createdAt.getTime() === arm.createdAt.getTime()
      : row.createdAt < arm.createdAt.lt;
  return onTime && (!arm.id || row.id < arm.id.lt);
}

const at = (minute: number) =>
  new Date(`2026-11-03T10:${String(minute).padStart(2, "0")}:00.000Z`);

const EVENTS: ScopedRow[] = [
  {
    id: "event-new",
    organizationId: ORG,
    artifactId: DOCUMENT,
    createdAt: at(30),
  },
  {
    id: "event-old",
    organizationId: ORG,
    artifactId: DOCUMENT,
    createdAt: at(10),
  },
];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("document activity comment entries (PLN-2250 T-1.5)", () => {
  it("places a thread's entry between two events by time", async () => {
    mockDocumentFeed({
      events: EVENTS,
      threads: [
        {
          id: "thread-1",
          organizationId: ORG,
          artifactId: DOCUMENT,
          createdAt: at(20),
        },
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.map((item) => [item.id, item.source])).toEqual([
      ["event:event-new", ActivityFeedItemSource.Event],
      ["comment:thread-1", ActivityFeedItemSource.Comment],
      ["event:event-old", ActivityFeedItemSource.Event],
    ]);
  });

  it("pages on from a page that ends on a comment entry, with no duplicates", async () => {
    mockDocumentFeed({
      events: EVENTS,
      threads: [
        {
          id: "thread-1",
          organizationId: ORG,
          artifactId: DOCUMENT,
          createdAt: at(20),
        },
      ],
    });

    const first =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: DOCUMENT,
        limit: 2,
      });
    const second =
      await artifactActivityFeedService.listActivityFeedWithComments({
        organizationId: ORG,
        artifactId: DOCUMENT,
        limit: 2,
        cursor: first.nextCursor,
      });

    expect(first.items.map((item) => item.id)).toEqual([
      "event:event-new",
      "comment:thread-1",
    ]);
    expect(first.nextCursor).not.toBeNull();
    expect(second.items.map((item) => item.id)).toEqual(["event:event-old"]);
    expect(second.nextCursor).toBeNull();
  });

  it("gives another org's thread no entry", async () => {
    mockDocumentFeed({
      events: [],
      threads: [
        {
          id: "thread-own",
          organizationId: ORG,
          artifactId: DOCUMENT,
          createdAt: at(20),
        },
        {
          id: "thread-other",
          organizationId: "org-2",
          artifactId: DOCUMENT,
          createdAt: at(25),
        },
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.map((item) => item.id)).toEqual(["comment:thread-own"]);
  });

  it("gives another document's thread no entry", async () => {
    mockDocumentFeed({
      events: [],
      threads: [
        {
          id: "thread-own",
          organizationId: ORG,
          artifactId: DOCUMENT,
          createdAt: at(20),
        },
        {
          id: "thread-other",
          organizationId: ORG,
          artifactId: "document-2",
          createdAt: at(25),
        },
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.map((item) => item.id)).toEqual(["comment:thread-own"]);
  });

  it("names each thread's stored surface, and omits it when the thread names none", async () => {
    const thread = (id: string, minute: number) => ({
      id,
      organizationId: ORG,
      artifactId: DOCUMENT,
      createdAt: at(minute),
    });
    mockDocumentFeed({
      events: [],
      threads: [
        {
          ...thread("thread-synced", 30),
          source: ThreadSource.Liveblocks,
          metadata: { version: 1 },
        },
        {
          ...thread("thread-timeline", 20),
          metadata: {
            kind: TRACE_COMMENT_METADATA_KIND,
            schemaVersion: TRACE_COMMENT_SCHEMA_VERSION,
            targetType: CommentTargetType.Document,
            surface: CommentSurface.DocumentTimeline,
          },
        },
        thread("thread-unplaced", 10),
      ],
    });

    const page = await artifactActivityFeedService.listActivityFeedWithComments(
      {
        organizationId: ORG,
        artifactId: DOCUMENT,
      }
    );

    expect(page.items.map((item) => [item.id, item.payload])).toEqual([
      [
        "comment:thread-synced",
        expect.objectContaining({ surface: CommentSurface.DocumentDetail }),
      ],
      [
        "comment:thread-timeline",
        expect.objectContaining({ surface: CommentSurface.DocumentTimeline }),
      ],
      ["comment:thread-unplaced", expect.any(Object)],
    ]);
    expect(page.items[2]?.payload).not.toHaveProperty("surface");
  });
});
