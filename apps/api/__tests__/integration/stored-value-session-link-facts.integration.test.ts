import { LinkType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { lastActivityContract } from "@/__tests__/support/stored-values/last-activity-contract";
import { pullRequestAndChangesContract } from "@/__tests__/support/stored-values/pull-request-and-changes-contract";
import { STORED_VALUE_ORACLES } from "@/__tests__/support/stored-values/render-audit";
import { renderStoredValueTriggerArgs } from "@/__tests__/support/stored-values/render-trigger-ddl";
import { repositoryAuthorityContract } from "@/__tests__/support/stored-values/repository-authority-contract";
import {
  createBranches,
  createSession,
  createSessionArtifact,
  createSessionDetail,
  linkIdOf,
  linkRow,
  linkWrote,
  PR_NUMBER,
  prMetadata,
  REPOSITORY,
  readFacts,
  rowsOf,
  runShippedEnqueue,
  seedWorld,
  setLinkMetadata,
  upsertRows,
  wroteAggregate,
} from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import {
  arranged,
  describeStoredValueContract,
  entriesWithoutAContract,
  readInstalledMarkTriggers,
  type StoredValueContract,
} from "@/__tests__/support/stored-values/stored-value-contract";
import { verifiedPublicationContract } from "@/__tests__/support/stored-values/verified-publication-contract";
import {
  createCommittedTestOrganizationTracker,
  createTestProject,
} from "@/__tests__/utils/db-helpers";
import { purgePhantomSessionsBatch } from "@/app/agent-sessions/phantom-retention-service";
import { purgeExpiredSessionsBatch } from "@/app/agent-sessions/retention-service";
import { upsertSessionBranchLinkRows } from "@/app/agent-sessions/service/artifact-links/session-branch-link-rows-upsert";
import {
  SessionBranchLinkEvidenceSource,
  upsertSessionBranchLink,
} from "@/app/agent-sessions/service/artifact-links/session-branch-link-writer";
import { artifactLinksService } from "@/app/artifact-links/service";
import { relinkPullRequestSessionLinksInTransaction } from "@/app/branches/pull-request-session-link-relink";
import { sessionLinkFactsStoredValue } from "@/app/branches/stored-values/branch-session-link-facts";
import { deleteOwnedComputeTarget } from "@/app/compute-targets/service/delete-owned";
import { projectsService } from "@/app/projects/service";
import { resolveStoredValueMarks } from "@/app/stored-values/drain-resolve";
import { STORED_VALUES } from "@/app/stored-values/registry";
import { StoredValuePriority } from "@/app/stored-values/stored-value-types";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

const EXPIRED_AT = new Date("2000-01-01T00:00:00.000Z");
const EXPIRY_CUTOFF = new Date("2000-01-02T00:00:00.000Z");
const BRANCH_LINK = { linkKind: SessionArtifactLinkKind.SessionBranch };
const PR_LINK = { linkKind: SessionArtifactLinkKind.SessionPr };
const REVIEW_EVENT = { kind: BranchLifecycleBoundaryKind.ReviewFeedback };
const NONE = [false, 0] as const;
const WROTE_ONE = [true, 1] as const;
const COUNTED_ONE = [false, 1] as const;

const NULL_PARTICIPATION_SHAPES: Record<string, unknown>[] = [
  { ...BRANCH_LINK, branchParticipation: BranchParticipationKind.Reviewed },
  { ...PR_LINK, relationTypes: [SessionPrRelationType.Reviewed] },
  {
    ...PR_LINK,
    relationTypes: [
      SessionPrRelationType.Created,
      SessionPrRelationType.Reviewed,
    ],
  },
  {
    ...PR_LINK,
    branchParticipation: BranchParticipationKind.Wrote,
    relationTypes: [SessionPrRelationType.Reviewed],
  },
  { ...BRANCH_LINK, relation: ArtifactRefRelation.Reviewed },
  { ...BRANCH_LINK, method: ArtifactRefMethod.PrReviewFeedbackCommand },
  { ...BRANCH_LINK, branchLifecycleEvents: [REVIEW_EVENT] },
  {
    ...BRANCH_LINK,
    relation: ArtifactRefRelation.Created,
    branchLifecycleEvents: [REVIEW_EVENT],
  },
];

const contract: StoredValueContract = {
  value: sessionLinkFactsStoredValue,
  oracleSql: STORED_VALUE_ORACLES[sessionLinkFactsStoredValue.key],
  async seedFixture() {
    const world = await seedWorld(organizations);
    const branches = await createBranches(
      world,
      NULL_PARTICIPATION_SHAPES.length + 1
    );
    const session = await createSession(world);
    await upsertRows(
      world,
      session,
      NULL_PARTICIPATION_SHAPES.map((metadata, index) =>
        linkRow(branches[index] ?? "", null, { ...metadata })
      )
    );
    await linkWrote(
      world,
      [session, await createSession(world)],
      branches.at(-1) ?? ""
    );
    return world.organizationId;
  },
  writerKinds: [
    {
      name: "batch branch-link upsert",
      async arrange() {
        const world = await seedWorld(organizations);
        const [wrote, reviewed] = await createBranches(world, 2);
        const session = await createSession(world);
        return arranged(
          world,
          () =>
            withDb.tx((tx) =>
              upsertSessionBranchLinkRows(tx, {
                organizationId: world.organizationId,
                sessionArtifactId: session,
                rows: [
                  linkRow(wrote ?? "", BranchParticipationKind.Wrote),
                  linkRow(reviewed ?? "", BranchParticipationKind.Reviewed),
                ],
              })
            ),
          [wrote ?? "", reviewed ?? ""],
          { [wrote ?? ""]: WROTE_ONE, [reviewed ?? ""]: NONE }
        );
      },
    },
    {
      name: "retry-drain single upsert",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        return arranged(
          world,
          () =>
            withDb.tx((tx) =>
              upsertSessionBranchLink(tx, {
                organizationId: world.organizationId,
                sessionArtifactId: session,
                branchArtifactId: branch,
                evidenceSource:
                  SessionBranchLinkEvidenceSource.IndependentBranch,
                aggregate: wroteAggregate("feat/retry"),
              })
            ),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "PR-lane null participation",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        await upsertRows(world, session, [
          linkRow(branch, BranchParticipationKind.Wrote),
        ]);
        return arranged(
          world,
          () =>
            upsertRows(world, session, [linkRow(branch, null, prMetadata())]),
          [branch],
          { [branch]: COUNTED_ONE }
        );
      },
    },
    {
      name: "PR-lane retract delete",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        await linkWrote(world, [session], branch);
        const linkId = await linkIdOf(session, branch);
        return arranged(
          world,
          () =>
            withDb(
              (db) => db.$executeRaw`
                DELETE FROM artifact_links
                WHERE organization_id = ${world.organizationId}::uuid
                  AND id = ANY(${[linkId]}::uuid[])
              `
            ),
          [branch],
          { [branch]: NONE }
        );
      },
    },
    {
      name: "PR relink moves the session to the target Branch",
      async arrange() {
        const world = await seedWorld(organizations);
        const [source = "", target = ""] = await createBranches(world, 2);
        const session = await createSession(world);
        await upsertRows(world, session, [
          linkRow(source, BranchParticipationKind.Wrote, prMetadata()),
        ]);
        return arranged(
          world,
          async () => {
            const moved = await withDb.tx((tx) =>
              relinkPullRequestSessionLinksInTransaction(tx, {
                organizationId: world.organizationId,
                pullRequestNumber: PR_NUMBER,
                repositoryFullName: REPOSITORY,
                sourceBranchArtifactIds: [source],
                targetBranchArtifactId: target,
              })
            );
            if (!moved) {
              throw new Error("relink moved nothing");
            }
          },
          [source, target],
          { [source]: NONE, [target]: COUNTED_ONE }
        );
      },
    },
    {
      name: "generic link delete (DELETE /artifact-links)",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        await linkWrote(world, [session], branch);
        const linkId = await linkIdOf(session, branch);
        return arranged(
          world,
          () => artifactLinksService.deleteLink(linkId, world.organizationId),
          [branch],
          { [branch]: NONE }
        );
      },
    },
    {
      name: "generic link create (POST /artifact-links)",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        return arranged(
          world,
          async () => {
            const created = await artifactLinksService.createLink(
              world.organizationId,
              {
                sourceId: session,
                targetId: branch,
                linkType: LinkType.RelatesTo,
                metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
              }
            );
            if (!created.ok) {
              throw new Error("link create refused");
            }
          },
          [branch],
          { [branch]: COUNTED_ONE }
        );
      },
    },
    {
      name: "metadata-only link kind change",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        await linkWrote(world, [session], branch);
        const linkId = await linkIdOf(session, branch);
        return arranged(
          world,
          () =>
            setLinkMetadata(linkId, {
              linkKind: SessionArtifactLinkKind.SessionPrProse,
            }),
          [branch],
          { [branch]: NONE }
        );
      },
    },
    {
      name: "retention sweep cascade",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const expired = await createSession(world, {
          lastActivityAt: EXPIRED_AT,
        });
        await linkWrote(world, [expired, await createSession(world)], branch);
        return arranged(
          world,
          () => withDb((db) => purgeExpiredSessionsBatch(db, EXPIRY_CUTOFF)),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "phantom sweep cascade",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const phantom = await createSession(world, {
          lastActivityAt: EXPIRED_AT,
        });
        await linkWrote(world, [phantom], branch);
        return arranged(
          world,
          () =>
            withDb((db) =>
              purgePhantomSessionsBatch(db, EXPIRY_CUTOFF, world.organizationId)
            ),
          [branch],
          { [branch]: NONE }
        );
      },
    },
    {
      name: "compute-target delete cascade",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const onTarget = await createSession(world, { target: 1 });
        await linkWrote(world, [onTarget, await createSession(world)], branch);
        return arranged(
          world,
          () =>
            deleteOwnedComputeTarget(
              world.targets[1] ?? "",
              world.organizationId,
              world.ownerId
            ),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "project delete cascade",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const projectId = await createTestProject(
          world.organizationId,
          world.ownerId,
          { name: `iss13964-${v7()}` }
        );
        const filed = await createSession(world, { projectId });
        await linkWrote(world, [filed, await createSession(world)], branch);
        return arranged(
          world,
          () => projectsService.delete(projectId, world.organizationId),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "raw-SQL session delete (clear-web-sessions.sql shape)",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSession(world);
        await linkWrote(world, [session], branch);
        return arranged(
          world,
          () =>
            withDb(
              (db) => db.$executeRaw`
                DELETE FROM artifacts
                WHERE type = 'SESSION' AND organization_id = ${world.organizationId}::uuid
              `
            ),
          [branch],
          { [branch]: NONE }
        );
      },
    },
    {
      name: "an orphan link becomes valid when its session_detail row arrives",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const session = await createSessionArtifact(world);
        await linkWrote(world, [session], branch);
        return arranged(
          world,
          () => createSessionDetail(world, session, `iss13964-${v7()}`, 0),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "ISS-12817 group write collapses a copy into its canonical session",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const externalId = `iss13964-copy-${v7()}`;
        const canonical = await createSession(world, { externalId });
        const copy = await createSession(world, {
          externalId: `${externalId}-pending`,
          target: 1,
        });
        await linkWrote(world, [canonical, copy], branch);
        return arranged(
          world,
          () =>
            withDb((db) =>
              db.sessionDetail.update({
                where: { artifactId: copy },
                data: { externalSessionId: externalId },
                select: { artifactId: true },
              })
            ),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "ISS-12817 canonical copy deleted",
      async arrange() {
        const world = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const externalId = `iss13964-copy-${v7()}`;
        const canonical = await createSession(world, { externalId });
        const copy = await createSession(world, { externalId, target: 1 });
        await linkWrote(world, [canonical, copy], branch);
        return arranged(
          world,
          () =>
            withDb((db) => db.artifact.delete({ where: { id: canonical } })),
          [branch],
          { [branch]: WROTE_ONE }
        );
      },
    },
    {
      name: "a Branch delete cascades through its links",
      async arrange() {
        const world = await seedWorld(organizations);
        const [doomed = "", kept = ""] = await createBranches(world, 2);
        const session = await createSession(world);
        await linkWrote(world, [session], doomed);
        await linkWrote(world, [session], kept);
        return arranged(
          world,
          () => withDb((db) => db.artifact.delete({ where: { id: doomed } })),
          [],
          { [kept]: WROTE_ONE }
        );
      },
    },
    {
      name: "cross-organization links never count",
      async arrange() {
        const world = await seedWorld(organizations);
        const other = await seedWorld(organizations);
        const [branch = ""] = await createBranches(world, 1);
        const foreignSession = await createSession(other);
        return arranged(
          world,
          () =>
            upsertRows(world, foreignSession, [
              linkRow(branch, BranchParticipationKind.Wrote),
            ]),
          [branch],
          { [branch]: NONE }
        );
      },
    },
  ],
};

describe.skipIf(!DATABASE_URL)(
  "ISS-13964 session_link_facts stored value",
  () => {
    afterEach(() => organizations.cleanup());

    it("has a contract for every registered stored value", () => {
      expect(
        entriesWithoutAContract([
          contract,
          verifiedPublicationContract(organizations),
          repositoryAuthorityContract(organizations),
          pullRequestAndChangesContract(organizations),
          lastActivityContract(organizations),
        ])
      ).toEqual([]);
    });

    describeStoredValueContract(contract, () => organizations.cleanup());

    it("installs exactly the rendered mark triggers, none reading a stored column (T-2.7)", async () => {
      const installed = await readInstalledMarkTriggers();
      const rendered = renderStoredValueTriggerArgs();
      expect([...installed.keys()].sort()).toEqual([...rendered.keys()]);
      for (const [table, args] of rendered) {
        expect(installed.get(table)?.args, table).toEqual(args);
        expect(installed.get(table)?.events, table).toEqual([
          "DELETE",
          "INSERT",
          "TRUNCATE",
          "UPDATE",
        ]);
      }
      const stored = new Set(
        STORED_VALUES.flatMap((value) =>
          value.columns.map((column) => `${value.target.table}.${column}`)
        )
      );
      const readsStored = [...installed].flatMap(([table, { specs }]) =>
        [...specs.values()]
          .flat()
          .filter((column) => stored.has(`${table}.${column}`))
      );
      expect(readsStored).toEqual([]);
    });

    it("backfill = recompute: the shipped enqueue settles every Branch to the oracle", async () => {
      const world = await seedWorld(organizations);
      const [wrote = "", counted = ""] = await createBranches(world, 2);
      const sessions = [await createSession(world), await createSession(world)];
      await linkWrote(world, sessions, wrote);
      await upsertRows(world, sessions[0] ?? "", [
        linkRow(counted, null, BRANCH_LINK),
      ]);
      await drainUntilQuiescent();
      await withDb(
        (db) => db.$executeRaw`
          UPDATE branch_detail SET has_wrote_session = false, session_count = 0
          WHERE organization_id = ${world.organizationId}::uuid
        `
      );
      expect((await readFacts(world)).stored).toEqual(
        rowsOf({
          [wrote]: { hasWroteSession: false, sessionCount: 0 },
          [counted]: { hasWroteSession: false, sessionCount: 0 },
        })
      );
      await runShippedEnqueue();
      await drainUntilQuiescent();
      const facts = await readFacts(world);
      expect(facts.stored).toEqual(facts.oracle);
      expect(facts.stored).toEqual(
        rowsOf({
          [wrote]: { hasWroteSession: true, sessionCount: 2 },
          [counted]: { hasWroteSession: false, sessionCount: 1 },
        })
      );
    });

    it("TRUNCATE of artifact_links writes one all mark and re-enqueues every Branch at backfill priority", async () => {
      const world = await seedWorld(organizations);
      const [branch = ""] = await createBranches(world, 1);
      await linkWrote(world, [await createSession(world)], branch);
      await drainUntilQuiescent();
      await withDb((db) => db.$executeRaw`TRUNCATE artifact_links CASCADE`);
      const marks = await withDb(
        (db) => db.$queryRaw<{ kind: string; org: string | null }[]>`
          SELECT subject_kind AS kind, organization_id::text AS org
          FROM stored_value_marks WHERE value_key = 'session_link_facts'
        `
      );
      expect(marks).toEqual([{ kind: "all", org: null }]);
      await resolveStoredValueMarks({
        valueKeys: [sessionLinkFactsStoredValue.key],
      });
      const queued = await withDb(
        (db) => db.$queryRaw<{ priority: number }[]>`
          SELECT priority::int AS priority FROM stored_value_queue
          WHERE value_key = 'session_link_facts' AND target_key = ${branch}
        `
      );
      expect(queued).toEqual([{ priority: StoredValuePriority.Backfill }]);
      await drainUntilQuiescent();
      const settled = await readFacts(world);
      expect(settled.stored).toEqual(settled.oracle);
      expect(settled.stored).toEqual(
        rowsOf({ [branch]: { hasWroteSession: false, sessionCount: 0 } })
      );
    });
  }
);
