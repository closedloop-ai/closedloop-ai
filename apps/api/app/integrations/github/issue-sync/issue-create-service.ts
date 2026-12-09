import {
  buildScopedDocumentPath,
  DOCUMENT_ROUTE_PREFIX,
} from "@repo/api/src/types/document";
import {
  GitHubIssueSyncState,
  gitHubIssuePublishSchema,
} from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, withDb } from "@repo/database";
import { issuePublicationMarker } from "@repo/github/issue-publication-body";
import {
  createRepositoryIssue,
  readRepositoryIssue,
  readRepositoryIssuePage,
} from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import {
  getUserTokenOctokit,
  type Octokit,
} from "@repo/github/user-token-auth";
import { z } from "zod";
import { resolveGitHubUserCredential } from "@/lib/github/github-user-credential";
import { claimGenerationFence, claimLeaseFence } from "./claim-fence";
import { importGitHubIssue } from "./import-issue";
import {
  githubIssueCreateIntake,
  readIssueCreateContext,
} from "./issue-create-intake";
import { githubIssueMutationService } from "./issue-mutation-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const requestSchema = gitHubIssuePublishSchema.extend({
  createAttempted: z.boolean().default(false),
  createAttemptedAt: z.iso.datetime().optional(),
  scanPage: z.number().int().positive().safe().default(1),
  publisherGithubUserId: z.string().min(1).optional(),
});
export const githubIssueCreateService = {
  ...githubIssueCreateIntake,
  async execute(claim: GitHubSyncRequest) {
    const input = requestSchema.parse(claim.payload);
    const context = claim.actorId
      ? await readIssueCreateContext(claim.organizationId, claim.actorId, input)
      : null;
    if (!context) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const existing = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
        },
      })
    );
    if (existing) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    const credential = await resolveGitHubUserCredential({
      organizationId: claim.organizationId,
      userId: context.actor.id,
      now: new Date(),
      capabilityScope: {
        normalizedTargetOwner: context.repository.owner,
        normalizedTargetRepo: context.repository.name,
      },
    });
    if (!credential.ok) {
      await githubSyncRequestQueue.reschedule(
        claim,
        `publication_${credential.denial}`,
        300
      );
      return;
    }
    const client = getUserTokenOctokit(credential.credential.token);
    const target = {
      owner: context.repository.owner,
      repo: context.repository.name,
    };
    const result = await obtainSourceIssue(
      client,
      claim,
      input,
      context,
      target,
      credential.credential.githubUserId
    );
    if (!result) {
      return;
    }
    const effects: Array<() => Promise<void>> = [];
    await withDb.tx(async (db) => {
      const owned = await db.gitHubSyncRequest.updateMany({
        where: claimLeaseFence(claim),
        data: { updatedAt: new Date() },
      });
      if (!owned.count) {
        return;
      }
      const mapped = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          host: "github.com",
          nodeId: result.node_id,
        },
      });
      if (mapped && mapped.artifactId !== input.artifactId) {
        await githubSyncRequestQueue.reschedule(
          claim,
          GitHubSyncRequestReason.IssueAlreadyLinked,
          300
        );
        return;
      }
      await db.gitHubIssueMirror.upsert({
        select: { id: true },
        where: {
          organizationId_host_nodeId: {
            organizationId: claim.organizationId,
            host: "github.com",
            nodeId: result.node_id,
          },
        },
        create: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          repositoryId: input.repositoryId,
          host: "github.com",
          nodeId: result.node_id,
          number: result.number,
          url: result.html_url,
          source: {},
          confirmed: input.issueNumber
            ? {}
            : { title: context.artifact.name, body: context.content },
          observedAt: new Date(0),
          state: GitHubIssueSyncState.Pending,
        },
        update: {},
      });
      await importGitHubIssue(
        claim.organizationId,
        input.repositoryId,
        result,
        {
          defer: (effect) => effects.push(effect),
          publishedFromNative: !input.issueNumber,
        }
      );
      if (!input.issueNumber && claim.actorId) {
        await githubIssueMutationService.enqueueMany(
          claim.organizationId,
          [input.artifactId],
          claim.actorId
        );
      }
      await githubSyncRequestQueue.settle(claim);
    });
    for (const effect of effects) {
      await effect();
    }
  },
};

async function obtainSourceIssue(
  client: Octokit,
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>,
  context: NonNullable<Awaited<ReturnType<typeof readIssueCreateContext>>>,
  target: { owner: string; repo: string },
  publisherGithubUserId: string
) {
  if (input.issueNumber) {
    return readExistingIssue(client, claim, target, input.issueNumber);
  }
  const marker = issuePublicationMarker(claim.organizationId, input.artifactId);
  if (input.createAttempted) {
    return recoverCreatedIssue(client, claim, input, target, marker);
  }
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return null;
  }
  const armed = await withDb((db) =>
    db.gitHubSyncRequest.updateMany({
      where: claimGenerationFence(claim),
      data: {
        payload: {
          ...input,
          createAttempted: true,
          createAttemptedAt: new Date().toISOString(),
          publisherGithubUserId,
        },
      },
    })
  );
  if (!armed.count) {
    return null;
  }
  const url = new URL(
    buildScopedDocumentPath(
      DOCUMENT_ROUTE_PREFIX,
      context.artifact.slug ?? input.artifactId,
      context.artifact.organization.slug
    ),
    process.env.NEXT_PUBLIC_APP_URL ?? "https://app.closedloop.ai"
  );
  const body = `${context.content}\n\n[View in ClosedLoop](${url.toString()})\n${marker}`;
  const created = await createRepositoryIssue(client, target, {
    title: context.artifact.name,
    body,
  });
  if (created.status !== GitHubProviderResultStatus.Success) {
    if (
      created.status ===
        GitHubProviderResultStatus.ProviderPermissionFiltered ||
      created.status === GitHubProviderResultStatus.ProviderRateLimit
    ) {
      await withDb((db) =>
        db.gitHubSyncRequest.updateMany({
          where: claimLeaseFence(claim),
          data: { payload: { ...input, createAttempted: false, scanPage: 1 } },
        })
      );
    }
    await githubSyncRequestQueue.reschedule(
      claim,
      created.status,
      "retryAfterSeconds" in created
        ? (created.retryAfterSeconds ?? undefined)
        : undefined
    );
    return null;
  }
  return created.value;
}

function hasIssueMarker(body: string | null | undefined, marker: string) {
  return typeof body === "string" && body.includes(marker);
}

async function readExistingIssue(
  client: Octokit,
  claim: GitHubSyncRequest,
  target: { owner: string; repo: string },
  issueNumber: number
) {
  const read = await readRepositoryIssue(client, {
    ...target,
    issueNumber,
  });
  if (read.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(claim, read.status);
    return null;
  }
  if (read.value.pull_request) {
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.PullRequestIsNotIssue,
      300
    );
    return null;
  }
  return read.value;
}

async function recoverCreatedIssue(
  client: Octokit,
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>,
  target: { owner: string; repo: string },
  marker: string
) {
  const read = await readRepositoryIssuePage(
    client,
    target,
    input.scanPage,
    input.createAttemptedAt
      ? new Date(
          new Date(input.createAttemptedAt).getTime() - 60_000
        ).toISOString()
      : undefined
  );
  if (read.status !== GitHubProviderResultStatus.Success) {
    await githubSyncRequestQueue.reschedule(
      claim,
      read.status,
      "retryAfterSeconds" in read
        ? (read.retryAfterSeconds ?? undefined)
        : undefined
    );
    return null;
  }
  const recovered = read.value.issues.find(
    (issue) =>
      hasIssueMarker(issue.body, marker) &&
      String(issue.user?.id) === input.publisherGithubUserId
  );
  if (recovered) {
    return recovered;
  }
  if (read.value.nextPage) {
    await withDb((db) =>
      db.gitHubSyncRequest.updateMany({
        where: claimLeaseFence(claim),
        data: {
          payload: { ...input, scanPage: read.value.nextPage },
          claimedAt: null,
          lastError: null,
          nextAttemptAt: new Date(),
        },
      })
    );
    return null;
  }
  await parkUnconfirmedCreate(claim, input);
  return null;
}

async function parkUnconfirmedCreate(
  claim: GitHubSyncRequest,
  input: z.infer<typeof requestSchema>
) {
  await githubSyncRequestQueue.reschedule(
    claim,
    GitHubSyncRequestReason.IssueCreateOutcomeUnconfirmed
  );
  const { createAttemptedAt: _attemptedAt, ...retained } = input;
  await withDb((db) =>
    db.gitHubSyncRequest.updateMany({
      where: claimGenerationFence(claim),
      data: {
        payload: { ...retained, createAttempted: false, scanPage: 1 },
        nextAttemptAt: AWAITING_ADMIN_RETRY,
      },
    })
  );
}

const AWAITING_ADMIN_RETRY = new Date("9999-12-31T00:00:00.000Z");
