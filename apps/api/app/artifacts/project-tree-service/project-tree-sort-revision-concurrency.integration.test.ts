/**
 * ISS-14439 sort-revision triggers against a real Postgres, two sessions at a
 * time (database-architect review F1 and F2). Each case orders the sessions
 * through `pg_blocking_pids`, never a sleep.
 */
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
  createTestUser,
} from "@/__tests__/utils/db-helpers";

const DATABASE_URL = keys().DATABASE_URL;
const LOCK_WAIT_POLL_MS = 20;
const LOCK_WAIT_ATTEMPTS = 500;
const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!DATABASE_URL)(
  "ISS-14439 sort-revision triggers under two sessions",
  () => {
    afterEach(async () => {
      await organizations.cleanup();
    });

    it("ISS-14439 F1 lets a comment removal and a delete of its thread both commit", async () => {
      const world = await seedProject(1);
      const [artifactId] = world.artifactIds;
      const { threadId, commentId } = await withDb(async (db) => {
        const thread = await db.commentThread.create({
          data: { organizationId: world.organizationId, artifactId },
        });
        const comment = await db.comment.create({
          data: {
            threadId: thread.id,
            authorId: world.userId,
            body: {},
            bodyFormat: CommentBodyFormat.RichV1,
          },
        });
        return { threadId: thread.id, commentId: comment.id };
      });
      const remover = new Client({ connectionString: DATABASE_URL });
      const deleter = new Client({ connectionString: DATABASE_URL });
      await Promise.all([remover.connect(), deleter.connect()]);
      try {
        // The thread DELETE takes the thread row before it cascades into the
        // comments; the explicit row lock holds that first step in place.
        await deleter.query("BEGIN");
        await deleter.query(
          "SELECT 1 FROM comment_threads WHERE id = $1::uuid FOR UPDATE",
          [threadId]
        );
        await remover.query("BEGIN");
        const removerPid = await backendPid(remover);
        const removal = settled(
          remover.query(
            "UPDATE comments SET deleted_at = now() WHERE id = $1::uuid",
            [commentId]
          )
        );
        const removalState = await blockedOrSettled(
          deleter,
          removerPid,
          removal
        );
        const deleterPid = await backendPid(deleter);
        const deletion = settled(
          deleter.query("DELETE FROM comment_threads WHERE id = $1::uuid", [
            threadId,
          ])
        );
        if (removalState === LockOutcome.Settled) {
          // The removal holds its comment row; the cascade waits on it.
          await blockedOrSettled(remover, deleterPid, deletion);
          await remover.query("COMMIT");
        }
        const outcomes = await Promise.all([removal, deletion]);
        expect(outcomes.map(sqlState)).toEqual([null, null]);
        const { rows } = await deleter.query(
          "SELECT count(*)::int AS threads FROM comment_threads WHERE id = $1::uuid",
          [threadId]
        );
        expect(rows).toEqual([{ threads: 0 }]);
        expect(sqlState(await settled(deleter.query("COMMIT")))).toBeNull();
        expect(
          await withDb((db) =>
            db.commentThread.count({ where: { id: threadId } })
          )
        ).toBe(0);
      } finally {
        await Promise.allSettled([
          remover.query("ROLLBACK"),
          deleter.query("ROLLBACK"),
        ]);
        await Promise.allSettled([remover.end(), deleter.end()]);
      }
    }, 20_000);

    it("ISS-14439 F2 lets two writers update artifacts of one project at once", async () => {
      const world = await seedProject(2);
      const [firstId, secondId] = world.artifactIds;
      const first = new Client({ connectionString: DATABASE_URL });
      const second = new Client({ connectionString: DATABASE_URL });
      await Promise.all([first.connect(), second.connect()]);
      try {
        await first.query("BEGIN");
        await first.query(
          "UPDATE artifacts SET name = 'First renamed', status = $2 WHERE id = $1::uuid",
          [firstId, DocumentStatus.InReview]
        );
        await second.query("BEGIN");
        const secondPid = await backendPid(second);
        const rename = settled(
          second.query(
            "UPDATE artifacts SET name = 'Second renamed', status = $2 WHERE id = $1::uuid",
            [secondId, DocumentStatus.InReview]
          )
        );
        const state = await blockedOrSettled(first, secondPid, rename);
        await first.query("COMMIT");
        expect(
          await withDb((db) =>
            db.artifact.count({ where: { id: firstId, name: "First renamed" } })
          )
        ).toBe(1);
        expect(sqlState(await rename)).toBeNull();
        await second.query("COMMIT");
        expect(state).toBe(LockOutcome.Settled);
      } finally {
        await Promise.allSettled([
          first.query("ROLLBACK"),
          second.query("ROLLBACK"),
        ]);
        await Promise.allSettled([first.end(), second.end()]);
      }
    }, 20_000);
  }
);

async function seedProject(artifactCount: number) {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const projectId = await createTestProject(organizationId, user.id);
  const artifactIds = await withDb((db) =>
    Promise.all(
      Array.from({ length: artifactCount }, (_, index) =>
        db.artifact
          .create({
            data: {
              organizationId,
              projectId,
              name: `Artifact ${index + 1}`,
              status: DocumentStatus.Draft,
              subtype: ArtifactSubtype.PRD,
              type: ArtifactType.DOCUMENT,
              sortOrder: index + 1,
            },
          })
          .then(({ id }) => id)
      )
    )
  );
  return { organizationId, userId: user.id, projectId, artifactIds };
}

const LockOutcome = {
  Blocked: "blocked",
  Settled: "settled",
} as const;
type LockOutcome = (typeof LockOutcome)[keyof typeof LockOutcome];

async function backendPid(connection: Client): Promise<number> {
  const {
    rows: [row],
  } = await connection.query<{ pid: number }>("SELECT pg_backend_pid() AS pid");
  if (!row) {
    throw new Error("pg_backend_pid returned no row");
  }
  return row.pid;
}

/** The query's error, or null once it succeeds. */
function settled(query: Promise<unknown>): Promise<unknown> {
  return query.then(
    () => null,
    (error: unknown) => error
  );
}

const PG_ERROR = z.object({ code: z.string() });

/** The SQLSTATE a query failed with, or null when it succeeded. */
function sqlState(error: unknown): string | null {
  if (error === null) {
    return null;
  }
  const parsed = PG_ERROR.safeParse(error);
  return parsed.success ? parsed.data.code : String(error);
}

/** Whether `pid` queued behind `holder` before `query` settled. */
async function blockedOrSettled(
  holder: Client,
  pid: number,
  query: Promise<unknown>
): Promise<LockOutcome> {
  let done = false;
  query.finally(() => {
    done = true;
  });
  for (let attempt = 0; attempt < LOCK_WAIT_ATTEMPTS; attempt += 1) {
    if (done) {
      return LockOutcome.Settled;
    }
    const {
      rows: [row],
    } = await holder.query<{ blocked: boolean }>(
      "SELECT pg_backend_pid() = ANY(pg_blocking_pids($1)) AS blocked",
      [pid]
    );
    if (row?.blocked) {
      return LockOutcome.Blocked;
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_POLL_MS));
  }
  throw new Error(`backend ${pid} neither settled nor waited on the holder`);
}
