import { GitHubPRState } from "@repo/api/src/types/github-status";
import { ArtifactType, withDb } from "@repo/database";
import { v7 as uuidv7 } from "uuid";
import { describe, expect, it } from "vitest";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { joinAmbientTransactionForSessionSyncWrites } from "../utils/db-helpers";
import {
  baseFixture,
  branchRef,
  type PrSyncFixture,
  pullRequestRef,
  syncSession,
} from "./agent-session-pr-sync-helpers";

const hasDatabase = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const REPO = "acme/widgets";
const EXTERNAL_SESSION_ID = "iss-13180-tiebreak-session";
const BRANCH_NAMES = ["feat/a", "feat/b", "feat/c", "feat/d"] as const;
const TIED_CREATED_AT = new Date("2026-10-27T12:00:00.000Z");
const READS = 5;

type BranchLink = { id: string; targetId: string; branchName: string };

describeIfDb("session linked branch on tied link createdAt (ISS-13180)", () => {
  it("picks the highest-id authored PR link's branch on every read when createdAt ties", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const { sessionArtifactId, links } = await syncSessionWithPrs(fx);
      const reminted = await remintIdsAgainstTargetOrder(links);
      const expected = [...reminted].sort(byIdAscending).at(-1);
      if (!expected) {
        throw new Error("fixture wrote no branch links");
      }

      const reads = await readBranchRepeatedly(fx, sessionArtifactId);

      expect(reads).toEqual(
        new Array(READS * 2).fill({
          branch: expected.branchName,
          branchArtifactId: expected.targetId,
        })
      );
    });
  });

  it("picks the latest observed time when observed times differ, whatever the id or createdAt", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const { sessionArtifactId, links } = await syncSessionWithPrs(fx);
      const ascendingById = [...links].sort(byIdAscending);
      for (const [index, link] of ascendingById.entries()) {
        await setLinkTimes(link.id, {
          observedAt: new Date(TIED_CREATED_AT.getTime() - index * 60_000),
          createdAt: new Date(TIED_CREATED_AT.getTime() + index * 60_000),
        });
      }
      const expected = ascendingById[0];
      if (!expected) {
        throw new Error("fixture wrote no branch links");
      }

      const reads = await readBranchRepeatedly(fx, sessionArtifactId);

      expect(reads).toEqual(
        new Array(READS * 2).fill({
          branch: expected.branchName,
          branchArtifactId: expected.targetId,
        })
      );
    });
  });

  it("falls back to the latest createdAt when no link has an observed time, whatever the id", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fx = await baseFixture();
      const { sessionArtifactId, links } = await syncSessionWithPrs(fx);
      const ascendingById = [...links].sort(byIdAscending);
      for (const [index, link] of ascendingById.entries()) {
        await setLinkTimes(link.id, {
          observedAt: null,
          createdAt: new Date(TIED_CREATED_AT.getTime() - index * 60_000),
        });
      }
      const expected = ascendingById[0];
      if (!expected) {
        throw new Error("fixture wrote no branch links");
      }

      const reads = await readBranchRepeatedly(fx, sessionArtifactId);

      expect(reads).toEqual(
        new Array(READS * 2).fill({
          branch: expected.branchName,
          branchArtifactId: expected.targetId,
        })
      );
    });
  });
});

async function syncSessionWithPrs(fx: PrSyncFixture): Promise<{
  sessionArtifactId: string;
  links: BranchLink[];
}> {
  await syncSession({
    ...fx,
    externalSessionId: EXTERNAL_SESSION_ID,
    artifactRefs: BRANCH_NAMES.flatMap((branchName, index) => [
      branchRef(REPO, branchName),
      pullRequestRef({
        repositoryFullName: REPO,
        prNumber: index + 1,
        branchName,
        state: GitHubPRState.Open,
      }),
    ]),
  });
  const session = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: fx.computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      select: { artifactId: true },
    })
  );
  const rows = await withDb((db) =>
    db.artifactLink.findMany({
      where: {
        sourceId: session.artifactId,
        target: { is: { type: ArtifactType.BRANCH } },
      },
      select: { id: true, targetId: true, target: { select: { name: true } } },
    })
  );
  const links = rows.map((row) => ({
    id: row.id,
    targetId: row.targetId,
    branchName: row.target.name,
  }));
  const names = links.map((link) => link.branchName).sort();
  if (names.join(",") !== [...BRANCH_NAMES].sort().join(",")) {
    throw new Error(`expected one link per PR branch, got ${names.join(",")}`);
  }
  return { sessionArtifactId: session.artifactId, links };
}

async function remintIdsAgainstTargetOrder(
  links: readonly BranchLink[]
): Promise<BranchLink[]> {
  const byTarget = [...links].sort((left, right) =>
    compareUuid(left.targetId, right.targetId)
  );
  const freshIdsDescending = byTarget.map(() => uuidv7()).reverse();
  const reminted: BranchLink[] = [];
  for (const [index, link] of byTarget.entries()) {
    const id = freshIdsDescending[index];
    if (!id) {
      throw new Error("ran out of fresh link ids");
    }
    await withDb(
      (db) =>
        db.$executeRaw`UPDATE artifact_links SET id = ${id}::uuid, created_at = ${TIED_CREATED_AT} WHERE id = ${link.id}::uuid`
    );
    reminted.push({ ...link, id });
  }
  return reminted;
}

function setLinkTimes(
  linkId: string,
  times: { observedAt: Date | null; createdAt: Date }
): Promise<number> {
  return withDb(
    (db) =>
      db.$executeRaw`UPDATE artifact_links SET created_at = ${times.createdAt}, branch_participation_observed_at = ${times.observedAt} WHERE id = ${linkId}::uuid`
  );
}

async function readBranchRepeatedly(
  fx: PrSyncFixture,
  sessionArtifactId: string
): Promise<{ branch: string | null; branchArtifactId: string | null }[]> {
  const reads: { branch: string | null; branchArtifactId: string | null }[] =
    [];
  for (let read = 0; read < READS; read += 1) {
    const [item] = await agentSessionsService.listByArtifactIds(
      fx.organizationId,
      [sessionArtifactId]
    );
    reads.push({
      branch: item?.branch ?? null,
      branchArtifactId: item?.branchArtifactId ?? null,
    });
    const detail = await agentSessionsService.findSessionDetail({
      organizationId: fx.organizationId,
      id: sessionArtifactId,
    });
    reads.push({
      branch: detail?.branch ?? null,
      branchArtifactId: detail?.branchArtifactId ?? null,
    });
  }
  return reads;
}

function compareUuid(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function byIdAscending(left: BranchLink, right: BranchLink): number {
  return compareUuid(left.id, right.id);
}
