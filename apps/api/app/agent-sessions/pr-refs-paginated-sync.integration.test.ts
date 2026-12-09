import { randomUUID } from "node:crypto";
import type { SessionPR } from "@repo/api/src/types/agent-session";
import { LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  type PersistedSessionPrRef,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  buildSessionChunk,
  type ChunkSyncContext,
  createComputeTarget,
  ingestChunk,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const REPO_FULL_NAME = "acme/web";
const DATA_REVISION = 7;
const OBSERVED_AT = "2026-06-10T10:30:00.000Z";
const FIRST_SYNC_AT = "2026-06-10T11:00:00.000Z";
const SECOND_SYNC_AT = "2026-06-10T12:00:00.000Z";

type SequenceContext = ChunkSyncContext & { externalSessionId: string };
type PrListPart = Record<string, unknown>;

describeIfDb(
  "ISS-9859: paginated PR sync through the real ingest (real Postgres)",
  () => {
    it("lands every prs page and keeps every linked ref across one sequence", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const ctx = await seedSequence("iss9859-sequence");
        const total = 5;
        const parts = [
          sequencePart(ctx, 0, total),
          {
            ...sequencePart(ctx, 1, total),
            ...pageZero({ prRefs: [prRef(1), prRef(2)] }),
          },
          {
            ...sequencePart(ctx, 2, total),
            ...laterPage({ prRefs: [prRef(3)] }),
          },

          {
            ...sequencePart(ctx, 3, total),
            ...laterPage({ prRefs: [], prs: [prEntry(1), prEntry(2)] }),
          },
          {
            ...sequencePart(ctx, 4, total),
            ...laterPage({ prRefs: [], prs: [prEntry(3), prEntry(4)] }),
          },
        ];

        for (const part of [
          parts[0],
          parts[1],
          parts[2],
          parts[3],

          parts[3],
          parts[4],
        ]) {
          await ingestChunk(ctx, randomUUID(), part);
        }

        const stored = await readSession(ctx);

        expect(stored.dataRevision).toBe(DATA_REVISION);
        expect(stored.pullRequests).toEqual(
          [1, 2, 3, 4].map((prNumber) => prEntry(prNumber))
        );

        expect(await linkedPrNumbers(ctx, stored.artifactId)).toEqual([
          1, 2, 3,
        ]);
      });
    });

    it("re-sync: page 0 replaces the blob, so a dropped PR and an old status go", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const ctx = await seedSequence("iss9859-resync");
        await firstSync(ctx);

        await syncSequence(ctx, SECOND_SYNC_AT, [
          pageZero({ prRefs: [prRef(1)] }),
          laterPage({ prRefs: [], prs: [prEntry(1, "merged")] }),
        ]);

        const stored = await readSession(ctx);
        expect(stored.pullRequests).toEqual([prEntry(1, "merged")]);
        expect(await linkedPrNumbers(ctx, stored.artifactId)).toEqual([1]);
      });
    });

    it("page 0 at a tie with no prs clears the blob when the session has no prs left", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const ctx = await seedSequence("iss9859-page-zero-clear");
        await firstSync(ctx);

        await syncSequence(ctx, SECOND_SYNC_AT, [
          pageZero({ prRefs: [prRef(1)] }),
        ]);

        const stored = await readSession(ctx);
        expect(stored.pullRequests).toBeNull();
      });
    });

    it("page 0 at a tie with prRefs: [] deletes the session's PR links", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const ctx = await seedSequence("iss9859-page-zero-empty-refs");
        await firstSync(ctx);

        await syncSequence(ctx, SECOND_SYNC_AT, [pageZero({ prRefs: [] })]);

        const stored = await readSession(ctx);
        expect(await linkedPrNumbers(ctx, stored.artifactId)).toEqual([]);
        expect(stored.pullRequests).toBeNull();
      });
    });

    it("CONTROL: a part with no marker at a tie keeps ISS-4946's preserve", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const ctx = await seedSequence("iss9859-no-marker-tie");
        await firstSync(ctx);

        await syncSequence(ctx, SECOND_SYNC_AT, [{ prRefs: [] }]);

        const stored = await readSession(ctx);
        expect(await linkedPrNumbers(ctx, stored.artifactId)).toEqual([1, 2]);
        expect(stored.pullRequests).toEqual([prEntry(1), prEntry(2)]);
      });
    });

    it("merges a marked part of a sequence longer than 100 parts", async () => {
      // ISS-14597: a sequence had at most 100 parts, and a longer one replaced.
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const ctx = await seedSequence("iss14597-long-sequence");
        const total = 101;

        await ingestChunk(ctx, randomUUID(), {
          ...sequencePart(ctx, 0, total),
          ...pageZero({ prRefs: [prRef(1), prRef(3)] }),
        });
        await ingestChunk(ctx, randomUUID(), {
          ...sequencePart(ctx, 1, total),
          ...laterPage({ prRefs: [prRef(2)] }),
        });

        const stored = await readSession(ctx);
        expect(await linkedPrNumbers(ctx, stored.artifactId)).toEqual([
          1, 2, 3,
        ]);
      });
    });
  }
);

async function firstSync(ctx: SequenceContext): Promise<void> {
  await syncSequence(ctx, FIRST_SYNC_AT, [
    pageZero({ prRefs: [prRef(1), prRef(2)] }),
    laterPage({ prRefs: [], prs: [prEntry(1), prEntry(2)] }),
  ]);
}

async function syncSequence(
  ctx: SequenceContext,
  updatedAt: string,
  prListParts: PrListPart[]
): Promise<void> {
  const total = prListParts.length + 1;
  const parts = [
    sequencePart(ctx, 0, total),
    ...prListParts.map((prListPart, offset) => ({
      ...sequencePart(ctx, offset + 1, total),
      ...prListPart,
    })),
  ];
  for (const part of parts) {
    await ingestChunk(ctx, randomUUID(), { ...part, updatedAt });
  }
}

function pageZero(page: PrListPart): PrListPart {
  return { ...page, prRefsPaginated: false };
}

function laterPage(page: PrListPart): PrListPart {
  return { ...page, prRefsPaginated: true };
}

async function seedSequence(label: string): Promise<SequenceContext> {
  const organizationId = await createTestOrganization();
  const owner = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    owner.id,
    label
  );

  await withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `repo-${organizationId}`,
          fullName: REPO_FULL_NAME,
        }),
        owner: "acme",
        name: "web",
        htmlUrl: `https://github.com/${REPO_FULL_NAME}`,
      },
      select: { id: true },
    })
  );
  return {
    organizationId,
    userId: owner.id,
    computeTargetId,
    externalSessionId: `sess-${label}`,
  };
}

function sequencePart(
  ctx: SequenceContext,
  index: number,
  total: number
): Record<string, unknown> {
  return {
    ...buildSessionChunk({
      externalSessionId: ctx.externalSessionId,
      name: "ISS-9859 paginated PRs",
      eventIds: [`evt-${index}`],
      chunk: { index, total },
      dataRevision: DATA_REVISION,
    }),
    artifactRefs: [1, 2, 3].map(pullRequestArtifactRef),
  };
}

function pullRequestArtifactRef(prNumber: number): Record<string, unknown> {
  return {
    kind: ArtifactRefTargetKind.PullRequest,
    repositoryFullName: REPO_FULL_NAME,
    prNumber,
    branchName: `feat/iss9859-pr-${prNumber}`,
    method: ArtifactRefMethod.PrCreateOutput,
    relation: ArtifactRefRelation.Created,
    observedAt: OBSERVED_AT,
  };
}

function prRef(prNumber: number): Record<string, unknown> {
  return {
    repositoryFullName: REPO_FULL_NAME,
    prNumber,
    relationType: SessionPrRelationType.Created,
  };
}

function prEntry(prNumber: number, status = "open"): SessionPR {
  return { num: prNumber, title: `PR #${prNumber}`, status };
}

function readSession(ctx: SequenceContext) {
  return withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: ctx.computeTargetId,
          externalSessionId: ctx.externalSessionId,
        },
      },
      select: { artifactId: true, dataRevision: true, pullRequests: true },
    })
  );
}

async function linkedPrNumbers(
  ctx: SequenceContext,
  sessionArtifactId: string
): Promise<number[]> {
  const links = await withDb((db) =>
    db.artifactLink.findMany({
      where: {
        organizationId: ctx.organizationId,
        sourceId: sessionArtifactId,
        linkType: LinkType.RelatesTo,
        ...sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
      },
      select: { metadata: true },
    })
  );
  return links
    .flatMap((link) => {
      const metadata = link.metadata as { prRefs?: PersistedSessionPrRef[] };
      return (metadata.prRefs ?? []).map((ref) => ref.prNumber);
    })
    .sort((left, right) => left - right);
}
