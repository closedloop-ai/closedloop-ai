import { randomUUID } from "node:crypto";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  BranchParticipationKind,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { Prisma, type PrismaClient, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readBatchSessionLinkEvidence } from "./batch-session-link-evidence";
import {
  sessionEvidenceLinkJoinSql,
  sessionEvidenceLinkPredicateSql,
} from "./branch-session-identity-sql";

const tracker = createCommittedTestOrganizationTracker();
const REPOSITORY = "acme/link-first";
const WIDE_LIMIT = 50;
const T_EARLY = new Date("2026-10-01T00:00:00.000Z");
const T_TIE = new Date("2026-10-02T00:00:00.000Z");
const T_LATE = new Date("2026-10-03T00:00:00.000Z");

type CommentRow = { branchId: string; authorId: string };
type Corpus = Awaited<ReturnType<typeof seedCorpus>>;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13297 link-first Branch comment window parity",
  () => {
    let corpus: Corpus;

    beforeAll(async () => {
      corpus = await seedCorpus(await tracker.create());
    });

    afterAll(() => tracker.cleanup());

    it("reads a Session shared by several Branches into each Branch's window", async () => {
      const { branches, users } = corpus;
      const { oracle, rows } = await readBoth(
        corpus.organizationId,
        [branches.first.id, branches.second.id],
        WIDE_LIMIT
      );
      expect(rows).toEqual(oracle);
      expect(authorsOf(rows, branches.first.id)).toEqual([
        users.firstOnly,
        ...users.tieInIdOrder,
        users.liveblocks,
      ]);
      expect(authorsOf(rows, branches.second.id)).toEqual([
        users.secondOnly,
        ...users.tieInIdOrder,
        users.liveblocks,
      ]);
    });

    it("returns no window for a Branch with no linked Sessions", async () => {
      const { branches } = corpus;
      const { oracle, rows } = await readBoth(
        corpus.organizationId,
        [branches.unlinked.id, branches.first.id],
        WIDE_LIMIT
      );
      expect(rows).toEqual(oracle);
      expect(authorsOf(rows, branches.unlinked.id)).toEqual([]);
      expect(authorsOf(rows, branches.first.id)).not.toEqual([]);
    });

    it("reads Native and Liveblocks threads and no other source", async () => {
      const { branches, users } = corpus;
      const { oracle, rows } = await readBoth(
        corpus.organizationId,
        [branches.first.id, branches.second.id],
        WIDE_LIMIT
      );
      expect(rows).toEqual(oracle);
      for (const branchId of [branches.first.id, branches.second.id]) {
        const authors = authorsOf(rows, branchId);
        expect(authors).toContain(users.tieInIdOrder[0]);
        expect(authors).toContain(users.liveblocks);
        expect(authors).not.toContain(users.github);
      }
    });

    it("breaks equal created_at by comment id inside each Branch's window", async () => {
      const { branches, users } = corpus;
      const { oracle, rows } = await readBoth(
        corpus.organizationId,
        [branches.first.id, branches.second.id],
        2
      );
      expect(rows).toEqual(oracle);
      const [firstTied, secondTied] = users.tieInIdOrder;
      expect(authorsOf(rows, branches.first.id)).toEqual([
        users.firstOnly,
        firstTied,
        secondTied,
      ]);
      expect(authorsOf(rows, branches.second.id)).toEqual([
        users.secondOnly,
        firstTied,
        secondTied,
      ]);
    });
  }
);

async function readBoth(
  organizationId: string,
  branchIds: readonly string[],
  commentLimit: number
): Promise<{ oracle: CommentRow[]; rows: CommentRow[] }> {
  const [oracle, evidence] = await withDb((db) =>
    Promise.all([
      readWithReplacedStatement(db, organizationId, branchIds, commentLimit),
      readBatchSessionLinkEvidence(db, organizationId, branchIds, commentLimit),
    ])
  );
  return { oracle, rows: [...evidence.commentsByBranch.values()].flat() };
}

function authorsOf(rows: readonly CommentRow[], branchId: string): string[] {
  return rows
    .filter((row) => row.branchId === branchId)
    .map((row) => row.authorId);
}

function readWithReplacedStatement(
  db: Pick<PrismaClient, "$queryRaw">,
  organizationId: string,
  branchIds: readonly string[],
  commentLimit: number
): Promise<CommentRow[]> {
  return db.$queryRaw<CommentRow[]>(Prisma.sql`
    WITH ranked AS (
      SELECT a.id AS "branchId", c.author_id AS "authorId",
        row_number() OVER (PARTITION BY a.id ORDER BY c.created_at, c.id) AS row_rank
      FROM artifacts a JOIN branch_detail b ON b.artifact_id = a.id AND b.organization_id = a.organization_id
      JOIN comment_threads t ON t.organization_id = a.organization_id
        AND t.source IN (${ThreadSource.Native}::"ThreadSource", ${ThreadSource.Liveblocks}::"ThreadSource")
      JOIN comments c ON c.thread_id = t.id AND c.deleted_at IS NULL
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.id = ANY(${[...branchIds]}::uuid[])
        AND a.type = ${ArtifactType.Branch}::"ArtifactType"
        AND t.artifact_id IN (
          SELECT al.source_id ${sessionEvidenceLinkJoinSql()}
          WHERE ${sessionEvidenceLinkPredicateSql()}
        )
    )
    SELECT "branchId", "authorId" FROM ranked WHERE row_rank <= ${commentLimit + 1}
    ORDER BY "branchId", row_rank
  `);
}

async function seedCorpus(organizationId: string) {
  const owner = await createTestUser(organizationId);
  const author = async () => (await createTestUser(organizationId)).id;
  const tieIds = [randomUUID(), randomUUID(), randomUUID()].sort();
  const tieAuthors = [await author(), await author(), await author()];
  const users = {
    firstOnly: await author(),
    secondOnly: await author(),
    liveblocks: await author(),
    github: await author(),
    deleted: await author(),
    rejectedLink: await author(),
    unlinkedSession: await author(),
    onBranch: await author(),
    tieInIdOrder: tieAuthors,
  };

  const branches = {
    first: await seedBranch(organizationId, "feat/first"),
    second: await seedBranch(organizationId, "feat/second"),
    unlinked: await seedBranch(organizationId, "feat/unlinked"),
  };
  const session = (label: string) =>
    createTestSessionDetail({ organizationId, userId: owner.id, label });
  const shared = await session("shared");
  const firstOnly = await session("first-only");
  const secondOnly = await session("second-only");
  const rejected = await session("rejected-link");
  const unlinked = await session("unlinked");

  await withDb(async (db) => {
    await db.artifactLink.createMany({
      data: [
        link(organizationId, shared, branches.first.id, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
        }),
        link(organizationId, shared, branches.second.id, {
          linkKind: SessionArtifactLinkKind.SessionPr,
        }),
        link(organizationId, firstOnly, branches.first.id, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
        }),
        link(organizationId, secondOnly, branches.second.id, {
          linkKinds: [SessionArtifactLinkKind.SessionPrSet],
        }),
        link(organizationId, rejected, branches.second.id, {
          linkKind: SessionArtifactLinkKind.SessionPrProse,
        }),
      ],
    });
    const thread = async (artifactId: string, source: ThreadSource) =>
      (
        await db.commentThread.create({
          data: { organizationId, artifactId, source },
          select: { id: true },
        })
      ).id;
    const sharedNative = await thread(shared, ThreadSource.Native);
    const sharedLiveblocks = await thread(shared, ThreadSource.Liveblocks);
    const sharedGitHub = await thread(shared, ThreadSource.Github);
    const firstOnlyNative = await thread(firstOnly, ThreadSource.Native);
    const secondOnlyLiveblocks = await thread(
      secondOnly,
      ThreadSource.Liveblocks
    );
    const rejectedNative = await thread(rejected, ThreadSource.Native);
    const unlinkedNative = await thread(unlinked, ThreadSource.Native);
    const branchNative = await thread(branches.first.id, ThreadSource.Native);
    await db.comment.createMany({
      data: [
        comment(sharedNative, tieAuthors[2], T_TIE, tieIds[2]),
        comment(sharedNative, tieAuthors[0], T_TIE, tieIds[0]),
        comment(sharedNative, tieAuthors[1], T_TIE, tieIds[1]),
        comment(sharedLiveblocks, users.liveblocks, T_LATE),
        comment(sharedGitHub, users.github, T_EARLY),
        comment(firstOnlyNative, users.firstOnly, T_EARLY),
        {
          ...comment(firstOnlyNative, users.deleted, T_EARLY),
          deletedAt: T_LATE,
        },
        comment(secondOnlyLiveblocks, users.secondOnly, T_EARLY),
        comment(rejectedNative, users.rejectedLink, T_EARLY),
        comment(unlinkedNative, users.unlinkedSession, T_EARLY),
        comment(branchNative, users.onBranch, T_EARLY),
      ],
    });
  });
  return { organizationId, branches, users };
}

async function seedBranch(organizationId: string, branchName: string) {
  return await withDb((db) =>
    db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.Branch,
        name: branchName,
        status: BranchStatus.Open,
        branch: {
          create: {
            organizationId,
            repositoryFullName: REPOSITORY,
            branchName,
            pushCoverageAvailability: BranchIdentityAvailability.Incomplete,
          },
        },
      },
      select: { id: true },
    })
  );
}

function link(
  organizationId: string,
  sessionId: string,
  branchId: string,
  metadata: Prisma.InputJsonObject
) {
  return {
    organizationId,
    sourceId: sessionId,
    targetId: branchId,
    linkType: LinkType.RelatesTo,
    branchParticipation: BranchParticipationKind.Wrote,
    metadata,
  };
}

function comment(
  threadId: string,
  authorId: string,
  createdAt: Date,
  id?: string
) {
  return {
    ...(id ? { id } : {}),
    threadId,
    authorId,
    createdAt,
    body: {},
    bodyFormat: CommentBodyFormat.RichV1,
  };
}
