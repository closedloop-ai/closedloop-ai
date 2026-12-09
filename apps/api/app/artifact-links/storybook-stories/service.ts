import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { HOSTED_STORYBOOK_REPOSITORY_FULL_NAME } from "@repo/api/src/types/storybook-origins";
import {
  type CreateStorybookStoryLinkResult,
  isStorybookComponentId,
  resolveStorybookEmbedBase,
  resolveStorybookStoryLocation,
  STORYBOOK_STORY_LINKABLE_SUBTYPES,
  type StorybookStoryLink,
  type StorybookStoryReference,
  storybookComponentIdOf,
  storybookEmbedLocation,
} from "@repo/api/src/types/storybook-story-link";
import { GitHubPRState, type TransactionClient, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { readCloudBranchCanonicalPullRequests } from "@/app/branches/branch-canonical-pull-request-cloud";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  ensureStorybookStoryArtifacts,
  storybookStoryArtifactKey,
} from "./story-artifacts";
import { readStorybookComponentStories } from "./storybook-index";

type CreateInput = {
  organizationId: string;
  userId: string;
  documentArtifactId: string;
  reference: StorybookStoryReference;
  recordLink?: RecordWriteInTransaction<{ id: string; created: boolean }>;
};

export const storybookStoryLinksService = {
  async create(
    input: CreateInput
  ): Promise<Result<CreateStorybookStoryLinkResult, StatusCode>> {
    const refusal = await documentRefusal(
      input.organizationId,
      input.documentArtifactId
    );
    if (refusal !== null) {
      return Result.err(refusal);
    }
    const written = await withDb.tx((tx) => writeStoryLink(tx, input));
    const branchMerged = await mergedHostedBranches(input.organizationId, [
      input.reference.branchName,
    ]);
    return Result.ok({
      ...(await toStoryLink(
        written.link,
        input.documentArtifactId,
        input.reference,
        branchMerged
      )),
      created: written.created,
    });
  },

  async listForDocument(
    organizationId: string,
    documentArtifactId: string
  ): Promise<StorybookStoryLink[]> {
    const rows = await withDb((db) =>
      db.artifactLink.findMany({
        where: {
          organizationId,
          sourceId: documentArtifactId,
          linkType: LinkType.RelatesTo,
          target: { type: ArtifactType.StorybookStory },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          createdAt: true,
          targetId: true,
          target: {
            select: {
              storybookStory: {
                select: {
                  storyId: true,
                  branchName: true,
                  deploymentUrl: true,
                },
              },
            },
          },
        },
      })
    );
    const merged = await mergedHostedBranches(
      organizationId,
      rows.map((row) => row.target.storybookStory?.branchName ?? null)
    );
    const links: Promise<StorybookStoryLink>[] = [];
    for (const row of rows) {
      const story = row.target.storybookStory;
      if (story === null) {
        log.error("storybook_story_link.detail_missing", {
          level: "error",
          status: "error",
          organizationId,
          documentArtifactId,
          storyArtifactId: row.targetId,
          linkId: row.id,
        });
        continue;
      }
      links.push(
        toStoryLink(
          { id: row.id, createdAt: row.createdAt, targetId: row.targetId },
          documentArtifactId,
          story,
          merged
        )
      );
    }
    return await Promise.all(links);
  },
};

async function documentRefusal(
  organizationId: string,
  documentArtifactId: string
): Promise<StatusCode | null> {
  const document = await withDb((db) =>
    db.artifact.findFirst({
      where: { id: documentArtifactId, organizationId },
      select: { type: true, subtype: true },
    })
  );
  if (document === null) {
    return Status.NotFound;
  }
  const linkable =
    document.type === ArtifactType.Document &&
    document.subtype !== null &&
    STORYBOOK_STORY_LINKABLE_SUBTYPES.has(document.subtype);
  return linkable ? null : Status.BadRequest;
}

async function writeStoryLink(tx: TransactionClient, input: CreateInput) {
  const { organizationId, reference } = input;
  const artifactIds = await ensureStorybookStoryArtifacts(tx, {
    organizationId,
    createdById: input.userId,
    references: [reference],
  });
  const storyArtifactId = artifactIds.get(storybookStoryArtifactKey(reference));
  if (storyArtifactId === undefined) {
    throw new Error("storybook story artifact did not resolve after ensure");
  }
  const inserted = await tx.artifactLink.createMany({
    data: [
      {
        organizationId,
        sourceId: input.documentArtifactId,
        targetId: storyArtifactId,
        linkType: LinkType.RelatesTo,
        metadata: {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
        },
      },
    ],
    skipDuplicates: true,
  });
  const link = await tx.artifactLink.findUniqueOrThrow({
    where: {
      sourceId_targetId_linkType: {
        sourceId: input.documentArtifactId,
        targetId: storyArtifactId,
        linkType: LinkType.RelatesTo,
      },
    },
    select: { id: true, createdAt: true, targetId: true },
  });
  const created = inserted.count === 1;
  await input.recordLink?.(tx, { id: link.id, created });
  return { link, created };
}

async function mergedHostedBranches(
  organizationId: string,
  branchNames: readonly (string | null)[]
): Promise<ReadonlySet<string>> {
  const names = [
    ...new Set(branchNames.filter((name): name is string => name !== null)),
  ];
  if (names.length === 0) {
    return new Set();
  }
  const { branches, canonical } = await withDb(async (db) => {
    const rows = await db.branchDetail.findMany({
      where: {
        organizationId,
        repositoryFullName: HOSTED_STORYBOOK_REPOSITORY_FULL_NAME,
        branchName: { in: names },
      },
      select: { artifactId: true, branchName: true },
    });
    return {
      branches: rows,
      canonical: await readCloudBranchCanonicalPullRequests(
        db,
        organizationId,
        rows.map((row) => row.artifactId)
      ),
    };
  });
  return new Set(
    branches
      .filter(
        (row) => canonical.get(row.artifactId)?.prState === GitHubPRState.MERGED
      )
      .map((row) => row.branchName)
  );
}

async function toStoryLink(
  link: { id: string; createdAt: Date; targetId: string },
  documentArtifactId: string,
  story: StorybookStoryReference,
  mergedBranches: ReadonlySet<string>
): Promise<StorybookStoryLink> {
  const reference: StorybookStoryReference = {
    storyId: story.storyId,
    branchName: story.branchName,
    deploymentUrl: story.deploymentUrl,
  };
  const options = {
    branchMerged:
      reference.branchName !== null && mergedBranches.has(reference.branchName),
  };
  const stories = await componentStories(reference, options);
  return {
    linkId: link.id,
    linkCreatedAt: link.createdAt,
    documentId: documentArtifactId,
    storyArtifactId: link.targetId,
    story: reference,
    componentId: storybookComponentIdOf(reference.storyId),
    location:
      stories?.[0]?.location ??
      resolveStorybookStoryLocation(reference, options),
    ...(stories === null ? {} : { stories }),
  };
}

async function componentStories(
  reference: StorybookStoryReference,
  options: { branchMerged: boolean }
): Promise<StorybookStoryLink["stories"] | null> {
  if (!isStorybookComponentId(reference.storyId)) {
    return null;
  }
  const base = resolveStorybookEmbedBase(reference, options);
  if (base === null) {
    return null;
  }
  const stories = await readStorybookComponentStories(base, reference.storyId);
  if (stories === null || stories.length === 0) {
    return null;
  }
  return stories.map((story) => ({
    storyId: story.storyId,
    name: story.name,
    location: storybookEmbedLocation(base, story.storyId),
  }));
}
