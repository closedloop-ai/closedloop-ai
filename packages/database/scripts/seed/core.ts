import {
  artifactRepositorySnapshotSchema,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { SlugPrefix } from "@repo/api/src/types/slug-prefix";
import { HOSTED_STORYBOOK_PRODUCTION_BRANCH } from "@repo/api/src/types/storybook-origins";
import {
  StorybookStoryStatus,
  storybookStoryLocatorKey,
} from "@repo/api/src/types/storybook-story-link";
import {
  ArtifactSubtype,
  ArtifactType,
  DocumentStatus,
  FeatureStatus,
  GitHubInstallationStatus,
  Priority,
  ProjectStatus,
  TeamRole,
} from "../../generated/client";
import type { TransactionClient } from "../../generated/internal/prismaNamespace";
import { pickRequired } from "./allocations";
import { seedBranchProductEvidence } from "./branch-product-evidence";
import {
  createSeedBatchTransactionRunner,
  createUpsertCounts,
  deterministicUuid,
  forEachSeedBatch,
  logUpsertSummary,
  seedLog,
  upsertRow,
} from "./helpers";
import type { SeedContext } from "./index";
import { resolveSeedRunPlan, SeedRngMode, type SeedRunPlan } from "./profiles";
import { buildLongTailIndexSequence } from "./rng";
import { seedStorybookStoryArtifactId } from "./storybook-story-identity";

const SLUG_TYPE_PREFIXES = Object.values(SlugPrefix);

const SEED_REPOSITORY_SNAPSHOT = artifactRepositorySnapshotSchema.parse({
  repositories: [],
  source: SnapshotSource.None,
});

export type CoreSeedResult = {
  teamId: string;
  projectIds: readonly string[];
  artifactIds: readonly string[];
  githubInstallationId: string;
  githubRepositoryId: string;
  branchArtifactId: string;
};

/**
 * Seeds the core organizational entities:
 * - One Team with the seed user as OWNER
 * - Two Projects under the organization, both assigned to the seed user
 * - SlugCounter rows for all artifact type prefixes
 *
 * All operations are idempotent: re-running the seed against an existing
 * database updates in place rather than inserting duplicates.
 *
 * @param prisma - Initialized PrismaClient connected to the target database.
 * @param context - Resolved organization and user identifiers.
 * @returns IDs for the seeded team and projects for use by downstream modules.
 */
export async function seedCoreEntities(
  prisma: TransactionClient,
  context: SeedContext,
  plan: SeedRunPlan = resolveSeedRunPlan()
): Promise<CoreSeedResult> {
  const { organizationId, userId } = context;
  const counts = createUpsertCounts();

  seedLog("Seeding core entities (Team, Projects, SlugCounters)…");

  const teamId = deterministicUuid(`team:${organizationId}:default`);
  const teamMemberId = deterministicUuid(`team-member:${teamId}:${userId}`);

  const team = await upsertRow({
    model: "Team",
    id: teamId,
    upsert: () =>
      prisma.team.upsert({
        where: { id: teamId },
        create: {
          id: teamId,
          organizationId,
          name: "Default Team",
          slug: "default",
        },
        update: {
          name: "Default Team",
        },
      }),
    counts,
  });

  await upsertRow({
    model: "TeamMember",
    id: teamMemberId,
    upsert: () =>
      prisma.teamMember.upsert({
        where: { id: teamMemberId },
        create: {
          id: teamMemberId,
          teamId: team.id,
          userId,
          role: TeamRole.OWNER,
        },
        update: {
          role: TeamRole.OWNER,
        },
        select: { id: true },
      }),
    counts,
  });

  const baseProjectDefinitions = [
    {
      key: `project:${organizationId}:platform-foundation`,
      name: "Platform Foundation",
      slug: "platform-foundation",
      description:
        "Core infrastructure, authentication, and shared service layer.",
      priority: Priority.HIGH,
      status: ProjectStatus.IN_PROGRESS,
    },
    {
      key: `project:${organizationId}:developer-experience`,
      name: "Developer Experience",
      slug: "developer-experience",
      description:
        "Tooling, documentation, and workflows that accelerate engineering velocity.",
      priority: Priority.MEDIUM,
      status: ProjectStatus.NOT_STARTED,
    },
  ] as const;

  const projectDefinitions = Array.from(
    { length: plan.targets.projects },
    (_unused, index) => {
      const base =
        baseProjectDefinitions[index % baseProjectDefinitions.length];
      if (index < baseProjectDefinitions.length) {
        return base;
      }
      const suffix = index + 1;
      return {
        key: `project:${organizationId}:scaled-${suffix}`,
        name: `Scaled Seed Project ${suffix}`,
        slug: `scaled-seed-project-${suffix}`,
        description: "Generated seed project for profile scale coverage.",
        priority: index % 2 === 0 ? Priority.HIGH : Priority.MEDIUM,
        status:
          index % 3 === 0
            ? ProjectStatus.IN_PROGRESS
            : ProjectStatus.NOT_STARTED,
      };
    }
  );

  const projectIds = projectDefinitions.map((def) =>
    deterministicUuid(def.key)
  );

  for (let i = 0; i < projectDefinitions.length; i++) {
    const def = projectDefinitions[i];
    const projectId = projectIds[i];

    await upsertRow({
      model: "Project",
      id: projectId,
      upsert: () =>
        prisma.project.upsert({
          where: { id: projectId },
          create: {
            id: projectId,
            organizationId,
            name: def.name,
            slug: def.slug,
            description: def.description,
            priority: def.priority,
            status: def.status,
            createdById: userId,
            assigneeId: userId,
          },
          update: {
            name: def.name,
            description: def.description,
            priority: def.priority,
          },
          select: { id: true },
        }),
      counts,
    });
  }

  for (const typePrefix of SLUG_TYPE_PREFIXES) {
    const slugCounterId = deterministicUuid(
      `slug-counter:${organizationId}:${typePrefix}`
    );

    await upsertRow({
      model: "SlugCounter",
      id: slugCounterId,
      upsert: () =>
        prisma.slugCounter.upsert({
          where: {
            organizationId_typePrefix: {
              organizationId,
              typePrefix,
            },
          },
          create: {
            id: slugCounterId,
            organizationId,
            typePrefix,
            currentValue: 0,
          },
          update: {},
          select: { id: true },
        }),
      counts,
    });
  }

  logUpsertSummary(counts);

  const artifactResult = await seedArtifacts(prisma, context, projectIds, plan);

  return {
    teamId: team.id,
    projectIds,
    artifactIds: artifactResult.artifactIds,
    githubInstallationId: artifactResult.githubInstallationId,
    githubRepositoryId: artifactResult.githubRepositoryId,
    branchArtifactId: artifactResult.branchArtifactId,
  };
}

/**
 * Seeds Artifact rows covering every ArtifactType and, for DOCUMENT artifacts,
 * every DocumentStatus value and every ArtifactSubtype value.
 *
 * For BRANCH and DEPLOYMENT artifact types a seed GitHub installation and
 * repository are created first (these are required FKs for BranchDetail).
 * PullRequestDetail rows are not seeded as a standalone artifact type — in the
 * schema, PullRequestDetail is a sub-record of BRANCH artifacts, not its own
 * ArtifactType.
 *
 * templateForType uniqueness (one template document per subtype per org) is
 * enforced by design: only a single TEMPLATE document is created per
 * ArtifactSubtype value, with a deterministic ID that is stable across reruns.
 *
 * All operations are idempotent — re-running the seed updates in place.
 *
 * @param prisma - Initialized PrismaClient connected to the target database.
 * @param context - Resolved organization and user identifiers.
 * @param projectIds - The two project IDs from the project seed step.
 * @returns Array of all seeded artifact IDs for use by downstream modules.
 */
async function seedArtifacts(
  prisma: TransactionClient,
  context: SeedContext,
  projectIds: readonly string[],
  plan: SeedRunPlan
): Promise<{
  artifactIds: string[];
  githubInstallationId: string;
  githubRepositoryId: string;
  branchArtifactId: string;
}> {
  const { organizationId, userId } = context;
  const counts = createUpsertCounts();
  const artifactIds: string[] = [];

  seedLog(
    `Seeding artifacts (${plan.targets.artifacts} target rows for ${plan.profile})...`
  );

  const githubInstallationId = deterministicUuid(
    `github-installation:${organizationId}:seed`
  );
  const githubRepositoryId = deterministicUuid(
    `github-repository:${organizationId}:seed`
  );

  await upsertRow({
    model: "GitHubInstallation",
    id: githubInstallationId,
    upsert: () =>
      prisma.gitHubInstallation.upsert({
        where: { id: githubInstallationId },
        create: {
          id: githubInstallationId,
          organizationId,
          installationId: `seed-installation-${organizationId}`,
          accountId: "seed-account-id",
          accountLogin: "seed-org",
          accountType: "Organization",
          senderLogin: "seed-user",
          senderId: "seed-sender-id",
          status: GitHubInstallationStatus.ACTIVE,
        },
        update: {
          status: GitHubInstallationStatus.ACTIVE,
        },
        select: { id: true },
      }),
    counts,
  });

  await upsertRow({
    model: "GitHubInstallationRepository",
    id: githubRepositoryId,
    upsert: () =>
      prisma.gitHubInstallationRepository.upsert({
        where: { id: githubRepositoryId },
        create: {
          id: githubRepositoryId,
          installationId: githubInstallationId,
          githubRepoId: `seed-repo-${organizationId}`,
          fullName: "seed-org/seed-repo",
          name: "seed-repo",
          owner: "seed-org",
          private: false,
        },
        update: {
          fullName: "seed-org/seed-repo",
        },
        select: { id: true },
      }),
    counts,
  });

  type DocumentArtifactDefinition = {
    key: string;
    name: string;
    slug: string;
    subtype: ArtifactSubtype;
    status: DocumentStatus | FeatureStatus;
    templateForType?: ArtifactSubtype;
    projectIndex: number;
  };

  const documentStatuses = Object.values(DocumentStatus);
  const featureStatuses = Object.values(FeatureStatus);

  const documentSubtypes: ArtifactSubtype[] = [
    ArtifactSubtype.PRD,
    ArtifactSubtype.IMPLEMENTATION_PLAN,
    ArtifactSubtype.DOC,
  ];

  const documentDefinitions: DocumentArtifactDefinition[] =
    documentStatuses.map((status, i) => ({
      key: `artifact:document:${organizationId}:status-${status.toLowerCase()}`,
      name: `Seed Document (${status})`,
      slug: `seed-doc-${status.toLowerCase().replace(/_/g, "-")}`,
      subtype: documentSubtypes[i % documentSubtypes.length],
      status,
      templateForType: undefined,
      projectIndex: i,
    }));

  const featureDefinitions: DocumentArtifactDefinition[] = featureStatuses.map(
    (status, i) => ({
      key: `artifact:feature:${organizationId}:status-${status.toLowerCase()}`,
      name: `Seed Feature (${status})`,
      slug: `seed-feature-${status.toLowerCase().replace(/_/g, "-")}`,
      subtype: ArtifactSubtype.FEATURE,
      status,
      templateForType: undefined,
      projectIndex: i + documentStatuses.length,
    })
  );

  const templateDefinitions: DocumentArtifactDefinition[] = Object.values(
    ArtifactSubtype
  )
    .filter(
      (subtype) =>
        subtype !== ArtifactSubtype.TEMPLATE &&
        subtype !== ArtifactSubtype.ISSUE
    )
    .map((subtype, i) => ({
      key: `artifact:template:${organizationId}:${subtype.toLowerCase()}`,
      name: `Seed Template (${subtype})`,
      slug: `seed-template-${subtype.toLowerCase().replace(/_/g, "-")}`,
      subtype: ArtifactSubtype.TEMPLATE,
      status: DocumentStatus.APPROVED,
      templateForType: subtype,
      projectIndex: i,
    }));

  const baseDocumentDefinitions = [
    ...documentDefinitions,
    ...featureDefinitions,
    ...templateDefinitions,
  ];
  const documentTarget = Math.max(0, plan.targets.artifacts - 9);
  const scaledDocumentCount = Math.max(
    0,
    documentTarget - baseDocumentDefinitions.length
  );
  const projectLongTailIndexes =
    plan.rngMode === SeedRngMode.Perf
      ? buildLongTailIndexSequence(scaledDocumentCount, projectIds.length)
      : null;
  const allDocumentDefinitions: DocumentArtifactDefinition[] = Array.from(
    { length: documentTarget },
    (_unused, index) => {
      const base =
        baseDocumentDefinitions[index % baseDocumentDefinitions.length];
      if (index < baseDocumentDefinitions.length) {
        return base;
      }
      const scaledIndex = index - baseDocumentDefinitions.length;
      const status = documentStatuses[index % documentStatuses.length];
      const subtype = documentSubtypes[index % documentSubtypes.length];
      return {
        key: `artifact:document:${organizationId}:scaled-${index + 1}`,
        name: `Scaled Seed Document ${index + 1}`,
        slug: `scaled-seed-document-${index + 1}`,
        subtype,
        status,
        templateForType: undefined,
        projectIndex: projectLongTailIndexes
          ? projectLongTailIndexes[scaledIndex]
          : index,
      };
    }
  );

  await forEachSeedBatch({
    items: allDocumentDefinitions,
    batchSize: plan.transaction.batchSize,
    label: "document artifacts",
    runBatch: createSeedBatchTransactionRunner(prisma, plan.transaction),
    run: async (def, _index, batchClient) => {
      const batchPrisma = batchClient ?? prisma;
      const artifactId = deterministicUuid(def.key);
      const projectId = pickRequired(
        projectIds,
        def.projectIndex,
        "seedArtifacts.projectIds"
      );

      const documentDetail = {
        templateForType: def.templateForType ?? null,
        repositorySnapshot: SEED_REPOSITORY_SNAPSHOT,
      };

      await upsertRow({
        model: "Artifact",
        id: artifactId,
        upsert: () =>
          batchPrisma.artifact.upsert({
            where: { id: artifactId },
            create: {
              id: artifactId,
              organizationId,
              projectId,
              type: ArtifactType.DOCUMENT,
              subtype: def.subtype,
              name: def.name,
              slug: def.slug,
              status: def.status,
              priority: Priority.MEDIUM,
              createdById: userId,
              assigneeId: userId,
              document: { create: documentDetail },
            },
            update: {
              name: def.name,
              status: def.status,
              document: {
                upsert: {
                  create: documentDetail,
                  update: { repositorySnapshot: SEED_REPOSITORY_SNAPSHOT },
                },
              },
            },
            select: { id: true },
          }),
        counts,
      });

      const documentVersionId = deterministicUuid(
        `document-version:${def.key}:v1`
      );
      await upsertRow({
        model: "DocumentVersion",
        id: documentVersionId,
        upsert: () =>
          batchPrisma.documentVersion.upsert({
            where: {
              documentId_version: { documentId: artifactId, version: 1 },
            },
            create: {
              id: documentVersionId,
              documentId: artifactId,
              version: 1,
              content: `# ${def.name}\n\nSynthetic seed content for development and testing. Replace via the document editor when exercising real authoring flows.\n`,
              createdById: userId,
            },
            update: {
              content: `# ${def.name}\n\nSynthetic seed content for development and testing. Replace via the document editor when exercising real authoring flows.\n`,
            },
            select: { id: true },
          }),
        counts,
      });

      artifactIds.push(artifactId);
    },
  });

  const branchArtifactId = deterministicUuid(
    `artifact:branch:${organizationId}:seed-feature-branch`
  );

  await upsertRow({
    model: "Artifact",
    id: branchArtifactId,
    upsert: () =>
      prisma.artifact.upsert({
        where: { id: branchArtifactId },
        create: {
          id: branchArtifactId,
          organizationId,
          projectId: pickRequired(
            projectIds,
            0,
            "seedArtifacts.branch.projectIds"
          ),
          type: ArtifactType.BRANCH,
          subtype: null,
          name: "seed/feature-branch",
          slug: `seed-branch-${organizationId.slice(0, 8)}`,
          status: "open",
          createdById: userId,
          branch: {
            create: {
              organizationId,
              repositoryId: githubRepositoryId,
              repositoryFullName: "seed-org/seed-repo",
              branchName: "seed/feature-branch",
              baseBranch: "main",
            },
          },
        },
        update: {
          name: "seed/feature-branch",
        },
        select: { id: true },
      }),
    counts,
  });

  artifactIds.push(branchArtifactId);

  const deploymentArtifactId = deterministicUuid(
    `artifact:deployment:${organizationId}:seed-preview`
  );

  await upsertRow({
    model: "Artifact",
    id: deploymentArtifactId,
    upsert: () =>
      prisma.artifact.upsert({
        where: { id: deploymentArtifactId },
        create: {
          id: deploymentArtifactId,
          organizationId,
          projectId: pickRequired(
            projectIds,
            1,
            "seedArtifacts.deployment.projectIds"
          ),
          type: ArtifactType.DEPLOYMENT,
          subtype: null,
          name: "Preview Deployment (seed)",
          slug: `seed-deployment-${organizationId.slice(0, 8)}`,
          status: "success",
          externalUrl: SEED_DEPLOYMENT_PREVIEW_URL,
          createdById: userId,
          deployment: {
            create: {
              environment: "preview",
              ref: "seed/feature-branch",
              sha: "abc1234",
              transient: true,
              production: false,
              branchArtifactId,
            },
          },
        },
        update: {
          externalUrl: SEED_DEPLOYMENT_PREVIEW_URL,
        },
        select: { id: true },
      }),
    counts,
  });

  artifactIds.push(deploymentArtifactId);

  const storyArtifactId = seedStorybookStoryArtifactId(organizationId);
  const storyReference = {
    storyId: "design-system-button--primary",
    branchName: HOSTED_STORYBOOK_PRODUCTION_BRANCH,
    deploymentUrl: null,
  };

  await upsertRow({
    model: "Artifact",
    id: storyArtifactId,
    upsert: () =>
      prisma.artifact.upsert({
        where: { id: storyArtifactId },
        create: {
          id: storyArtifactId,
          organizationId,
          projectId: null,
          type: ArtifactType.STORYBOOK_STORY,
          subtype: null,
          name: storyReference.storyId,
          status: StorybookStoryStatus.Linked,
          createdById: userId,
          storybookStory: {
            create: {
              organizationId,
              ...storyReference,
              locatorKey: storybookStoryLocatorKey(storyReference),
            },
          },
        },
        update: {
          name: storyReference.storyId,
        },
        select: { id: true },
      }),
    counts,
  });

  artifactIds.push(storyArtifactId);

  const computeTargetId = deterministicUuid(
    `compute-target:${organizationId}:seed`
  );

  await upsertRow({
    model: "ComputeTarget",
    id: computeTargetId,
    upsert: () =>
      prisma.computeTarget.upsert({
        where: { id: computeTargetId },
        create: {
          id: computeTargetId,
          organizationId,
          userId,
          machineName: "seed-machine",
          platform: "darwin",
        },
        update: {
          machineName: "seed-machine",
        },
        select: { id: true },
      }),
    counts,
  });

  const sessionArtifactId = deterministicUuid(
    `artifact:session:${organizationId}:seed-session`
  );
  const sessionStartedAt = new Date("2026-01-01T10:00:00.000Z");
  const sessionUpdatedAt = new Date("2026-01-01T11:00:00.000Z");

  await upsertRow({
    model: "Artifact",
    id: sessionArtifactId,
    upsert: () =>
      prisma.artifact.upsert({
        where: { id: sessionArtifactId },
        create: {
          id: sessionArtifactId,
          organizationId,
          projectId: null,
          type: ArtifactType.SESSION,
          subtype: null,
          name: "Seed Agent Session",
          slug: `seed-session-${organizationId.slice(0, 8)}`,
          status: "active",
          createdById: userId,
          session: {
            create: {
              organizationId,
              computeTargetId,
              externalSessionId: `seed-session-${organizationId}`,
              harness: "claude",
              model: "claude-opus",
              cwd: "/workspace/seed-worktree",
              repositoryFullName: "seed-org/seed-repo",
              sessionStartedAt,
              sessionUpdatedAt,
              estimatedCost: 0,
              lastActivityAt: sessionStartedAt,
            },
          },
        },
        update: {
          name: "Seed Agent Session",
        },
        select: { id: true },
      }),
    counts,
  });

  artifactIds.push(sessionArtifactId);

  await seedBranchProductEvidence(prisma, {
    organizationId,
    githubRepositoryId,
    projectId: pickRequired(
      projectIds,
      0,
      "seedArtifacts.collaborators.projectIds"
    ),
    computeTargetId,
  });

  logUpsertSummary(counts);

  return {
    artifactIds,
    githubInstallationId,
    githubRepositoryId,
    branchArtifactId,
  };
}

const SEED_DEPLOYMENT_PREVIEW_URL =
  "https://preview.example.com/seed-repo/seed-feature-branch";
