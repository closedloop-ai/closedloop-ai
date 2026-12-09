import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { parseJsonObject } from "@/lib/json-schema";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubIssueStateProjectionService = {
  refreshRepository(organizationId: string, repositoryId: string) {
    return withDb((db) =>
      db.$executeRaw(Prisma.sql`
      UPDATE github_issue_sync_repositories r
      SET state=CASE WHEN r.state IN (${GitHubIssueSyncState.Syncing},${GitHubIssueSyncState.Pending}) THEN ${GitHubIssueSyncState.Current} ELSE r.state END,
        last_error=CASE WHEN r.state IN (${GitHubIssueSyncState.Syncing},${GitHubIssueSyncState.Pending}) THEN NULL ELSE r.last_error END,
        last_synced_at=r.scan_started_at,scan_started_at=NULL
      WHERE r.organization_id=${organizationId}::uuid AND r.repository_id=${repositoryId}::uuid
        AND r.issue_page=1 AND r.issue_cursor IS NULL AND r.scan_started_at IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM github_sync_requests q WHERE q.organization_id=r.organization_id AND q.kind=${GitHubSyncWorkKind.IssueSnapshot} AND q.payload->>'repositoryId'=r.repository_id::text)`)
    );
  },
  async refresh(claim: GitHubSyncRequest) {
    const payload = parseJsonObject(claim.payload);
    const command = parseJsonObject(payload?.command);
    const artifact = z
      .uuid()
      .safeParse(payload?.artifactId ?? command?.artifactId);
    const repository = z.uuid().safeParse(payload?.repositoryId);
    const issue = z
      .number()
      .int()
      .positive()
      .safe()
      .safeParse(payload?.issueNumber);
    const artifactId = artifact.success ? artifact.data : null;
    const repositoryId = repository.success ? repository.data : null;
    const issueNumber = issue.success ? issue.data : null;
    if (repositoryId) {
      await this.refreshRepository(claim.organizationId, repositoryId);
    }
    if (!(artifactId || (repositoryId && issueNumber))) {
      return;
    }
    await withDb.tx(async (db) => {
      const rows = await db.$queryRaw<
        {
          id: string;
          artifactId: string;
          repositoryId: string;
          number: number;
        }[]
      >(Prisma.sql`
        SELECT id,artifact_id AS "artifactId",repository_id AS "repositoryId",number
        FROM github_issue_mirrors WHERE organization_id=${claim.organizationId}::uuid
          AND state=${GitHubIssueSyncState.Pending}
          AND (${artifactId}::uuid=artifact_id
            OR (repository_id=${repositoryId}::uuid AND number=${issueNumber}::int))
        FOR UPDATE`);
      const mirror = rows[0];
      if (!mirror) {
        return;
      }
      const pending = await db.gitHubSyncRequest.findFirst({
        where: {
          organizationId: claim.organizationId,
          kind: { not: GitHubSyncWorkKind.NotifyFailure },
          OR: [
            { payload: { path: ["artifactId"], equals: mirror.artifactId } },
            {
              payload: {
                path: ["command", "artifactId"],
                equals: mirror.artifactId,
              },
            },
            {
              AND: [
                {
                  payload: {
                    path: ["repositoryId"],
                    equals: mirror.repositoryId,
                  },
                },
                { payload: { path: ["issueNumber"], equals: mirror.number } },
              ],
            },
          ],
        },
        select: { id: true },
      });
      if (!pending) {
        await db.gitHubIssueMirror.updateMany({
          where: {
            id: mirror.id,
            organizationId: claim.organizationId,
            state: GitHubIssueSyncState.Pending,
            conflict: { equals: Prisma.DbNull },
          },
          data: { state: GitHubIssueSyncState.Current },
        });
      }
    });
  },
};
