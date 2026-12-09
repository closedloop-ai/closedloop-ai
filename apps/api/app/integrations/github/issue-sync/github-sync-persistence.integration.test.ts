import { randomUUID } from "node:crypto";
import {
  ArtifactType,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import {
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document";
import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
  GitHubSyncConflictChoice,
} from "@repo/api/src/types/github-issue-sync";
import { GitHubInstallationStatus, Prisma, withDb } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import {
  autoRollbackTransactionJoining,
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { artifactLinksService } from "@/app/artifact-links/service";
import { documentListPopulationSql } from "@/app/documents/document-list-definition";
import { hydrateDocumentList } from "@/app/documents/document-list-hydrate";
import { documentService } from "@/app/documents/document-service";
import {
  sourceVisibleArtifactSql,
  sourceVisibleProjectSql,
} from "@/lib/github/source-access";
import { jsonObjectSchema } from "@/lib/json-schema";
import { githubIssueStateProjectionService } from "./issue-state-projection-service";
import { commandOperationKey } from "./project-mutation-service";
import { githubProjectSourceItemsService } from "./project-source-items-service";
import { githubProjectSourceService } from "./project-source-service";
import {
  projectValueWriteDecision,
  readProjectValueBaseline,
  resolveProjectValuePublicationConflicts,
} from "./project-value-publication-conflicts";
import { githubSyncRequestQueue } from "./request-queue";
import { githubIssueSyncService } from "./service";
import { githubSourceAccessService } from "./source-access/service";
import { githubIssueStatusMappingBatch } from "./status-mapping-batch";
import { githubIssueStatusMappingWorker } from "./status-mapping-worker";
import { GitHubSyncWorkKind } from "./work-kind";

vi.mock("@/app/documents/document-service", async (original) => ({
  ...(await original<object>()),
  indexDocumentProjection: vi.fn(),
}));
vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: { resolveBlocksForChangedArtifacts: vi.fn() },
}));

const describeWithDatabase = process.env.DATABASE_URL
  ? describe
  : describe.skip;
const joinAmbientTransaction = autoRollbackTransactionJoining(
  "These cases execute real PostgreSQL read/projection/UPSERT statements and assert their rows. Claim/commit ordering and post-commit effects have separate focused tests; fixture rollback intentionally joins the inner transactions."
);

describeWithDatabase(
  "GitHub sync native persistence and JSON query contracts",
  () => {
    it("serves imported ISSs through the canonical list/DTO and native typed graph while paging full source values", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          const definition = documentListPopulationSql(
            { organizationId: f.org, type: DocumentType.Feature },
            new Date()
          );
          const ids = await withDb((db) =>
            db.$queryRaw<{ id: string }[]>(
              Prisma.sql`SELECT a.id FROM artifacts a WHERE ${definition}`
            )
          );
          expect(ids.map((row) => row.id)).toContain(f.issue.id);
          const rows = await hydrateDocumentList([f.issue.id], f.org, {
            withCustomFields: false,
            withDependencyCounts: false,
            withParentIds: false,
          });
          expect(rows[0]).toMatchObject({
            id: f.issue.id,
            type: DocumentType.Feature,
            githubSource: { nodeId: "I1", repositoryId: f.repo.id },
          });
          expect(rows[0].githubSource?.providerMetadata).toBeUndefined();
          const detail = await documentService.findByIdSimple(
            f.issue.id,
            f.org
          );
          expect(detail?.githubSource?.providerMetadata).toMatchObject({
            node_id: "I1",
            sub_issues_summary: {
              total: 1,
              completed: 0,
              percent_completed: 0,
            },
          });
          const links = await artifactLinksService.findResolvedLinksPage(
            f.org,
            f.issue.id,
            LinkDirection.Target,
            { skip: 0, take: 26 },
            LinkType.Blocks
          );
          expect(links.items).toContainEqual(
            expect.objectContaining({
              sourceId: f.issue.id,
              targetId: f.other.id,
              linkType: LinkType.Blocks,
            })
          );
          const facts = await githubProjectSourceService.read(
            f.org,
            f.project.id
          );
          expect(facts?.facts).toMatchObject({
            readme: "Full source README",
          });
          expect(facts?.facts).not.toHaveProperty("items");
          expect(facts?.fieldBindings?.F1.customFieldId).toBe(f.field.id);
          const page = await githubProjectSourceItemsService.read(
            f.org,
            f.project.id
          );
          expect(page?.items).toHaveLength(50);
          expect(page?.hasMore).toBe(true);
          expect(page?.items[0]).toMatchObject({
            itemId: "ITEM-0000",
            artifactId: f.issue.id,
            values: [
              {
                fieldId: "F1",
                customFieldId: f.field.id,
                providerMetadata: { optionId: "DONE" },
              },
            ],
          });
          expect(
            (
              await githubProjectSourceItemsService.read(
                f.org,
                f.project.id,
                page?.nextItemId
              )
            )?.items
          ).toHaveLength(50);
        },
        { timeout: 25_000 }
      ));

    it("executes status ownership JSON joins, latest-intent UPSERTs and the changed-only worker query against PostgreSQL", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          const resolved = await githubIssueStatusMappingBatch.resolve(
            f.org,
            [f.issue.id],
            IssueStatus.Done
          );
          expect(resolved.failures.size).toBe(0);
          expect(resolved.targets).toHaveLength(1);
          expect(resolved.targets[0].command).toMatchObject({
            projectId: f.project.id,
            itemId: "ITEM-0000",
            fieldId: "F1",
            value: { singleSelectOptionId: "DONE" },
          });
          expect(
            (
              await githubIssueStatusMappingBatch.enqueueResolved(
                f.org,
                f.user.id,
                resolved.targets
              )
            ).ok
          ).toBe(true);
          const first = await withDb((db) =>
            db.gitHubSyncRequest.findFirstOrThrow({
              where: {
                organizationId: f.org,
                kind: GitHubSyncWorkKind.PublishProject,
              },
            })
          );
          await withDb((db) =>
            db.gitHubSyncRequest.update({
              where: { id: first.id },
              data: { claimedAt: new Date() },
            })
          );
          const leased = await withDb((db) =>
            db.gitHubSyncRequest.findUniqueOrThrow({
              where: { id: first.id },
            })
          );
          const secondActor = await createTestUser(f.org);
          expect(
            (
              await githubIssueStatusMappingBatch.enqueueResolved(
                f.org,
                secondActor.id,
                resolved.targets
              )
            ).ok
          ).toBe(true);
          const latest = await withDb((db) =>
            db.gitHubSyncRequest.findUniqueOrThrow({
              where: { id: first.id },
            })
          );
          expect(latest.actorId).toBe(secondActor.id);
          expect(latest.claimGeneration).toBe(first.claimGeneration + 1);
          expect(latest.claimedAt).toEqual(leased.claimedAt);
          const claim = await withDb((db) =>
            db.gitHubSyncRequest.create({
              data: {
                organizationId: f.org,
                operationKey: "status-sql-proof",
                subjectKey: f.repo.id,
                kind: GitHubSyncWorkKind.StatusMapping,
                claimedAt: new Date(),
                payload: {
                  repositoryId: f.repo.id,
                  projectId: f.project.id,
                  fieldId: "F1",
                },
              },
            })
          );
          await githubIssueStatusMappingWorker.execute(claim);
          expect(
            (
              await withDb((db) =>
                db.artifact.findUniqueOrThrow({ where: { id: f.issue.id } })
              )
            ).status
          ).toBe(IssueStatus.Done);
          expect(
            await withDb((db) =>
              db.gitHubSyncRequest.findUnique({ where: { id: claim.id } })
            )
          ).toBeNull();
        },
        { timeout: 25_000 }
      ));

    it("claims a fresh legacy-shape live relation before 100 older historical enrichments", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          await githubSyncRequestQueue.enqueueLatestMany(f.org, [
            ...Array.from({ length: 100 }, (_, index) => ({
              operationKey: `old-${index}`,
              subjectKey: `history-${index}`,
              kind: GitHubSyncWorkKind.IssueRelations,
              payload: { artifactId: f.issue.id, historical: true },
            })),
            {
              operationKey: "fresh-live",
              subjectKey: "live",
              kind: GitHubSyncWorkKind.IssueRelations,
              payload: { artifactId: f.issue.id },
            },
          ]);
          await withDb((db) =>
            db.gitHubSyncRequest.updateMany({
              where: {
                organizationId: f.org,
                operationKey: { startsWith: "old-" },
              },
              data: { nextAttemptAt: new Date("2026-01-01T00:00:00Z") },
            })
          );
          expect(
            (await githubSyncRequestQueue.claim(f.org))?.operationKey
          ).toBe("fresh-live");
        },
        { timeout: 25_000 }
      ));

    it("advances the incremental recovery watermark only after all persisted source snapshots settle", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          const started = new Date("2026-12-04T12:00:00.000Z");
          await withDb((db) =>
            db.gitHubIssueSyncRepository.create({
              data: {
                organizationId: f.org,
                repositoryId: f.repo.id,
                issuePage: 1,
                scanStartedAt: started,
                state: GitHubIssueSyncState.Syncing,
              },
            })
          );
          const pending = await withDb((db) =>
            db.gitHubSyncRequest.create({
              data: {
                organizationId: f.org,
                operationKey: "source-snapshot",
                subjectKey: f.repo.id,
                kind: GitHubSyncWorkKind.IssueSnapshot,
                payload: { repositoryId: f.repo.id },
              },
            })
          );
          await githubIssueStateProjectionService.refreshRepository(
            f.org,
            f.repo.id
          );
          expect(
            (
              await withDb((db) =>
                db.gitHubIssueSyncRepository.findUniqueOrThrow({
                  where: { repositoryId: f.repo.id },
                })
              )
            ).lastSyncedAt
          ).toBeNull();
          await withDb((db) =>
            db.gitHubSyncRequest.deleteMany({
              where: { id: pending.id, organizationId: f.org },
            })
          );
          await githubIssueStateProjectionService.refreshRepository(
            f.org,
            f.repo.id
          );
          expect(
            await withDb((db) =>
              db.gitHubIssueSyncRepository.findUniqueOrThrow({
                where: { repositoryId: f.repo.id },
              })
            )
          ).toMatchObject({
            state: GitHubIssueSyncState.Current,
            lastSyncedAt: started,
            scanStartedAt: null,
          });
        },
        { timeout: 25_000 }
      ));

    it("closes a finished scan after an enrichment failure marked the repository failed, keeping the failure visible", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          const started = new Date("2026-12-04T12:00:00.000Z");
          await withDb((db) =>
            db.gitHubIssueSyncRepository.create({
              data: {
                organizationId: f.org,
                repositoryId: f.repo.id,
                issuePage: 1,
                scanStartedAt: started,
                state: GitHubIssueSyncState.Failed,
                lastError: "provider_unavailable",
              },
            })
          );
          await githubIssueStateProjectionService.refreshRepository(
            f.org,
            f.repo.id
          );
          expect(
            await withDb((db) =>
              db.gitHubIssueSyncRepository.findUniqueOrThrow({
                where: { repositoryId: f.repo.id },
              })
            )
          ).toMatchObject({
            state: GitHubIssueSyncState.Failed,
            lastError: "provider_unavailable",
            lastSyncedAt: started,
            scanStartedAt: null,
          });
        },
        { timeout: 25_000 }
      ));

    it("persists a fresh provider scalar conflict without overwriting other source item metadata, then rebases its queued intent", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          await withDb((db) =>
            db.gitHubProjectFieldMirror.updateMany({
              where: {
                projectMirror: {
                  organizationId: f.org,
                  projectId: f.project.id,
                },
              },
              data: {
                confirmedValues: {
                  "ITEM-0000": { singleSelectOptionId: "TODO" },
                },
              },
            })
          );
          const command = {
            kind: GitHubProjectCommandKind.SetFieldValue,
            projectId: f.project.id,
            itemId: "ITEM-0000",
            fieldId: "F1",
            value: { singleSelectOptionId: "OTHER" },
          } satisfies GitHubProjectCommand;
          const baseline = await readProjectValueBaseline(f.org, command);
          expect(baseline).toEqual({ singleSelectOptionId: "TODO" });
          const mirror = await withDb((db) =>
            db.gitHubProjectMirror.findUniqueOrThrow({
              where: { projectId: f.project.id },
            })
          );
          const claim = await withDb((db) =>
            db.gitHubSyncRequest.create({
              data: {
                organizationId: f.org,
                actorId: f.user.id,
                operationKey: commandOperationKey(
                  command,
                  f.user.id,
                  undefined
                ),
                subjectKey: `project:${f.project.id}`,
                kind: GitHubSyncWorkKind.PublishProject,
                claimedAt: new Date(),
                payload: {
                  command,
                  baseValue: baseline ?? null,
                  desired: {
                    name: f.project.name,
                    description: f.project.description ?? "",
                    status: f.project.status,
                  },
                  base: {},
                },
              },
            })
          );
          const remote = {
            __typename: "ProjectV2ItemFieldSingleSelectValue",
            field: { id: "F1" },
            optionId: "DONE",
            name: "Done",
          };
          expect(
            await projectValueWriteDecision(
              claim,
              command,
              mirror,
              { singleSelectOptionId: "DONE" },
              baseline,
              remote
            )
          ).toBeNull();
          const conflicted = await withDb((db) =>
            db.gitHubProjectMirror.findUniqueOrThrow({
              where: { id: mirror.id },
            })
          );
          expect(conflicted.conflict).toMatchObject({
            "customField:F1:ITEM-0000": {
              local: { singleSelectOptionId: "OTHER" },
              remote: { singleSelectOptionId: "DONE" },
            },
          });
          expect(
            (await githubProjectSourceItemsService.read(f.org, f.project.id))
              ?.items[0].values[0].providerMetadata
          ).toMatchObject(remote);
          expect(
            (await githubProjectSourceItemsService.read(f.org, f.project.id))
              ?.items[1].providerMetadata
          ).toMatchObject({
            content: { __typename: "DraftIssue", title: "Draft 1" },
          });
          expect(
            await resolveProjectValuePublicationConflicts(
              f.org,
              f.project.id,
              f.user.id,
              { "customField:F1:ITEM-0000": GitHubSyncConflictChoice.Local },
              jsonObjectSchema.parse(conflicted.conflict)
            )
          ).toBe(true);
          expect(
            (
              await withDb((db) =>
                db.gitHubSyncRequest.findUniqueOrThrow({
                  where: { id: claim.id },
                })
              )
            ).payload
          ).toMatchObject({
            baseValue: { singleSelectOptionId: "DONE" },
            progress: {},
          });
        },
        { timeout: 25_000 }
      ));

    it("counts metadata, PR attachment and Project-subject publications against their actual repositories", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          await withDb((db) =>
            db.gitHubProjectMirror.update({
              where: { projectId: f.project.id },
              data: { repositories: { connect: { id: f.repo.id } } },
            })
          );
          await withDb((db) =>
            db.gitHubSyncRequest.createMany({
              data: [
                {
                  organizationId: f.org,
                  operationKey: "metadata",
                  subjectKey: f.repo.id,
                  kind: GitHubSyncWorkKind.PublishIssueMetadata,
                  payload: { command: { artifactId: f.issue.id } },
                },
                {
                  organizationId: f.org,
                  operationKey: "pr",
                  subjectKey: f.repo.id,
                  kind: GitHubSyncWorkKind.PublishClosingPullRequest,
                  payload: { artifactId: f.issue.id },
                },
                {
                  organizationId: f.org,
                  operationKey: "project",
                  subjectKey: `project:${f.project.id}`,
                  kind: GitHubSyncWorkKind.PublishProject,
                  payload: { command: { projectId: f.project.id } },
                },
              ],
            })
          );
          const status = await githubIssueSyncService.read(f.org);
          expect(
            status.repositories.find((repo) => repo.repositoryId === f.repo.id)
              ?.pendingOperations
          ).toBe(3);
        },
        { timeout: 25_000 }
      ));

    it("keeps disabled-sync content visible but rejects revoked, unclaimed and cross-org source reads in both Prisma and SQL", () =>
      joinAmbientTransaction(
        async () => {
          const f = await fixture();
          await withDb((db) =>
            db.gitHubIssueSyncConfig.update({
              where: { organizationId: f.org },
              data: { enabled: false },
            })
          );
          expect(
            await documentService.findByIdSimple(f.issue.id, f.org)
          ).not.toBeNull();
          expect(
            await githubProjectSourceService.read(f.org, f.project.id)
          ).not.toBeNull();
          const foreign = await createTestOrganization();
          expect(
            await documentService.findByIdSimple(f.issue.id, foreign)
          ).toBeNull();
          expect(
            await githubProjectSourceItemsService.read(foreign, f.project.id)
          ).toBeNull();
          await withDb((db) =>
            db.gitHubInstallation.update({
              where: { id: f.installation.id },
              data: { organizationId: null },
            })
          );
          expect(
            await documentService.findByIdSimple(f.issue.id, f.org)
          ).toBeNull();
          const visible = await withDb((db) =>
            db.$queryRaw<{ issue: boolean; project: boolean }[]>(
              Prisma.sql`SELECT ${sourceVisibleArtifactSql(Prisma.sql`${f.issue.id}::uuid`, f.org)} AS issue,${sourceVisibleProjectSql(Prisma.sql`${f.project.id}::uuid`, f.org)} AS project`
            )
          );
          expect(visible).toEqual([{ issue: false, project: false }]);
          expect(
            await githubSourceAccessService.read(f.org, {
              artifactIds: [f.issue.id, f.other.id],
            })
          ).toEqual({ restrictedArtifactIds: [f.issue.id] });
          await withDb((db) =>
            db.gitHubInstallation.update({
              where: { id: f.installation.id },
              data: {
                organizationId: f.org,
                status: GitHubInstallationStatus.SUSPENDED,
              },
            })
          );
          expect(
            await githubProjectSourceService.read(f.org, f.project.id)
          ).toBeNull();
          await withDb((db) =>
            db.gitHubInstallation.update({
              where: { id: f.installation.id },
              data: { status: GitHubInstallationStatus.ACTIVE },
            })
          );
          await withDb((db) =>
            db.gitHubInstallationRepository.update({
              where: { id: f.repo.id },
              data: { removedAt: new Date() },
            })
          );
          expect(
            await documentService.findByIdSimple(f.issue.id, f.org)
          ).toBeNull();
        },
        { timeout: 25_000 }
      ));
  }
);

async function fixture() {
  const org = await createTestOrganization();
  const user = await createTestUser(org);
  const suffix = randomUUID();
  return withDb(async (db) => {
    const team = await db.team.create({
      data: { organizationId: org, name: "Source team", slug: "source-team" },
    });
    const project = await db.project.create({
      data: {
        organizationId: org,
        createdById: user.id,
        name: "Source Project",
        teams: { create: { teamId: team.id } },
      },
    });
    const installation = await db.gitHubInstallation.create({
      data: {
        organizationId: org,
        installationId: suffix,
        accountId: "1",
        accountLogin: "source-org",
        accountType: "Organization",
        senderLogin: "owner",
        senderId: "1",
        status: GitHubInstallationStatus.ACTIVE,
      },
    });
    const repo = await db.gitHubInstallationRepository.create({
      data: {
        installationId: installation.id,
        githubRepoId: "1",
        fullName: "source-org/repo",
        owner: "source-org",
        name: "repo",
        private: true,
      },
    });
    const issue = await db.artifact.create({
      data: {
        organizationId: org,
        createdById: user.id,
        type: ArtifactType.Document,
        subtype: DocumentType.Feature,
        name: "Native imported ISS",
        slug: "ISS-1",
        status: IssueStatus.Todo,
        document: {
          create: {
            repositorySnapshot: {
              repositories: [],
              source: SnapshotSource.None,
            },
            versions: {
              create: {
                version: 1,
                content: "Native issue body",
                createdById: user.id,
              },
            },
          },
        },
      },
    });
    const other = await db.artifact.create({
      data: {
        organizationId: org,
        type: ArtifactType.Document,
        subtype: DocumentType.Feature,
        name: "Dependent",
        status: IssueStatus.Todo,
        document: {
          create: {
            repositorySnapshot: {
              repositories: [],
              source: SnapshotSource.None,
            },
          },
        },
      },
    });
    const source = {
      __typename: "ProjectV2",
      id: "P1",
      title: "Source Project",
      readme: "Full source README",
      fields: {
        nodes: [
          {
            id: "F1",
            name: "Status",
            dataType: "SINGLE_SELECT",
            options: [
              { id: "TODO", name: "Todo" },
              { id: "DONE", name: "Done" },
            ],
          },
        ],
        pageInfo: { hasNextPage: false, endCursor: null },
      },
      items: {
        nodes: Array.from({ length: 1000 }, (_, index) => ({
          id: `ITEM-${String(index).padStart(4, "0")}`,
          content: index
            ? {
                __typename: "DraftIssue",
                id: `DRAFT-${index}`,
                title: `Draft ${index}`,
              }
            : { __typename: "Issue", id: "I1", title: "Native imported ISS" },
          fieldValues: {
            nodes: [
              {
                __typename: "ProjectV2ItemFieldSingleSelectValue",
                field: { id: "F1" },
                optionId: "DONE",
                name: "Done",
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        })),
        pageInfo: { hasNextPage: false, endCursor: null },
      },
    };
    const mirror = await db.gitHubProjectMirror.create({
      data: {
        organizationId: org,
        installationId: installation.id,
        projectId: project.id,
        host: "github.com",
        nodeId: "P1",
        ownerId: "OWNER1",
        url: "https://github.com/orgs/source-org/projects/1",
        source,
        confirmed: {},
        observedAt: new Date(),
      },
    });
    await db.gitHubIssueMirror.create({
      select: { id: true },
      data: {
        organizationId: org,
        artifactId: issue.id,
        repositoryId: repo.id,
        host: "github.com",
        nodeId: "I1",
        number: 1,
        url: "https://github.com/source-org/repo/issues/1",
        source: {
          node_id: "I1",
          state: "open",
          sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 },
        },
        confirmed: { status: IssueStatus.Todo },
        state: GitHubIssueSyncState.Current,
        observedAt: new Date(),
        projectsComplete: true,
        projects: { connect: { id: mirror.id } },
      },
    });
    await db.artifactLink.create({
      select: { id: true },
      data: {
        organizationId: org,
        sourceId: issue.id,
        targetId: other.id,
        linkType: LinkType.Blocks,
      },
    });
    const field = await db.customField.create({
      data: {
        organizationId: org,
        name: "Status",
        fieldType: CustomFieldType.Enum,
      },
    });
    await db.gitHubProjectFieldMirror.create({
      select: { id: true },
      data: {
        projectMirrorId: mirror.id,
        providerFieldId: "F1",
        customFieldId: field.id,
        namePrefix: "",
        confirmedDefinition: {},
        itemArtifactIds: { "ITEM-0000": issue.id },
      },
    });
    await db.gitHubIssueSyncConfig.create({
      select: { organizationId: true },
      data: {
        organizationId: org,
        configuredById: user.id,
        enabled: true,
        projectTeamId: team.id,
        statusMappings: [
          {
            repositoryId: repo.id,
            projectId: project.id,
            fieldId: "F1",
            optionStatuses: { TODO: IssueStatus.Todo, DONE: IssueStatus.Done },
            outboundOptions: {
              [IssueStatus.Todo]: "TODO",
              [IssueStatus.Done]: "DONE",
            },
          },
        ],
      },
    });
    return { org, user, project, installation, repo, issue, other, field };
  });
}
