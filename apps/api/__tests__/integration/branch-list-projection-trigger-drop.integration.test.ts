import { readFileSync } from "node:fs";
import path from "node:path";
import { GitHubPRState } from "@repo/api/src/types/github";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 as uuidv7 } from "uuid";
import { afterEach, describe, expect, it } from "vitest";
import { seedCorpus } from "@/__tests__/support/branches/branch-list-sql-parity.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();
const SOURCE_MIGRATION = path.resolve(
  import.meta.dirname,
  "../../../../packages/database/prisma/migrations/20261105052200_iss13638_branch_list_projections/migration.sql"
);
const CREATE_TRIGGER_TABLE_G = /^CREATE TRIGGER "\w+"\nAFTER \w+ ON "(\w+)"/gm;

afterEach(() => committedOrganizations.cleanup());

type Fixture = {
  organizationId: string;
  branchId: string;
  sessionId: string;
  pullRequestId: string;
  firstUserId: string;
  secondUserId: string;
  tagId: string;
  githubThreadId: string;
  githubCommentId: string;
  sessionThreadId: string;
  externalAuthorId: string;
  installationId: string;
  repositoryId: string;
};

type WriteCase = {
  table: string;
  write: (fixture: Fixture) => Prisma.Sql;
};

const WRITE_CASES: WriteCase[] = [
  {
    table: "artifacts",
    write: (f) =>
      Prisma.sql`UPDATE artifacts SET priority = 'HIGH' WHERE id = ${f.branchId}::uuid`,
  },
  {
    table: "branch_detail",
    write: (f) =>
      Prisma.sql`UPDATE branch_detail SET branch_name = 'renamed' WHERE artifact_id = ${f.branchId}::uuid`,
  },
  {
    table: "branch_activity_atoms",
    write: (f) => Prisma.sql`
      INSERT INTO branch_activity_atoms (id, version, organization_id, branch_artifact_id, source, source_event_id, occurred_at, attribution_kind, completeness)
      VALUES (${uuidv7()}::uuid, 1, ${f.organizationId}::uuid, ${f.branchId}::uuid, 'git_head', ${`iss13964-${uuidv7()}`}, now(), 'branch', 'complete')`,
  },
  {
    table: "pull_request_detail",
    write: (f) =>
      Prisma.sql`UPDATE pull_request_detail SET is_draft = true WHERE id = ${f.pullRequestId}::uuid`,
  },
  {
    table: "artifact_links",
    write: (f) =>
      Prisma.sql`UPDATE artifact_links SET branch_participation = 'reviewed' WHERE target_id = ${f.branchId}::uuid`,
  },
  {
    table: "session_detail",
    write: (f) =>
      Prisma.sql`UPDATE session_detail SET last_activity_at = now() WHERE artifact_id = ${f.sessionId}::uuid`,
  },
  {
    table: "comment_threads",
    write: (f) => Prisma.sql`
      INSERT INTO comment_threads (id, organization_id, artifact_id, source, updated_at)
      VALUES (${uuidv7()}::uuid, ${f.organizationId}::uuid, ${f.branchId}::uuid, 'NATIVE', now())`,
  },
  {
    table: "comments",
    write: (f) => Prisma.sql`
      INSERT INTO comments (id, thread_id, author_id, body, body_format, updated_at)
      VALUES (${uuidv7()}::uuid, ${f.sessionThreadId}::uuid, ${f.firstUserId}::uuid, '{}'::jsonb, 'MARKDOWN', now())`,
  },
  {
    table: "github_comment_thread_projections",
    write: (f) =>
      Prisma.sql`UPDATE github_comment_thread_projections SET deleted_at = now() WHERE thread_id = ${f.githubThreadId}::uuid`,
  },
  {
    table: "github_comment_projections",
    write: (f) =>
      Prisma.sql`UPDATE github_comment_projections SET github_deleted_at = now() WHERE comment_id = ${f.githubCommentId}::uuid`,
  },
  {
    table: "pull_request_comment_acquisitions",
    write: (f) => Prisma.sql`
      INSERT INTO pull_request_comment_acquisitions (pull_request_detail_id, lane, organization_id, generation, status, listed_at, incomplete_streak, recorded_at)
      VALUES (${f.pullRequestId}::uuid, 'ISSUE_COMMENTS', ${f.organizationId}::uuid, 1, 'COMPLETE', now(), 0, now())`,
  },
  {
    table: "branch_push_contributions",
    write: (f) => Prisma.sql`
      INSERT INTO branch_push_contributions (id, organization_id, branch_artifact_id, repository_full_name, ref_name, before_sha, after_sha, source, source_event_id, provider_user_id, actor_type)
      VALUES (${uuidv7()}::uuid, ${f.organizationId}::uuid, ${f.branchId}::uuid, 'acme/widgets', 'target', ${"a".repeat(40)}, ${"b".repeat(40)}, 'webhook', ${uuidv7()}, '42', 'User')`,
  },
  {
    table: "artifact_activity_events",
    write: (f) => Prisma.sql`
      INSERT INTO artifact_activity_events (id, organization_id, artifact_id, actor_type, actor_id, action)
      VALUES (${uuidv7()}::uuid, ${f.organizationId}::uuid, ${f.branchId}::uuid, 'user', ${f.secondUserId}, 'updated')`,
  },
  {
    table: "branch_file_changes",
    write: (f) =>
      Prisma.sql`DELETE FROM branch_file_changes WHERE branch_artifact_id = ${f.branchId}::uuid`,
  },
  {
    table: "tag_artifacts",
    write: (f) =>
      Prisma.sql`DELETE FROM tag_artifacts WHERE artifact_id = ${f.branchId}::uuid`,
  },
  {
    table: "tags",
    write: (f) =>
      Prisma.sql`UPDATE tags SET name = 'renamed-tag' WHERE id = ${f.tagId}::uuid`,
  },
  {
    table: "users",
    write: (f) =>
      Prisma.sql`UPDATE users SET first_name = 'Renamed' WHERE id = ${f.secondUserId}::uuid`,
  },
  {
    table: "github_user_connections",
    write: (f) => Prisma.sql`
      INSERT INTO github_user_connections (id, organization_id, user_id, github_user_id, login, normalized_login, updated_at)
      VALUES (${uuidv7()}::uuid, ${f.organizationId}::uuid, ${f.secondUserId}::uuid, '4242', 'renamed', 'renamed', now())`,
  },
  {
    table: "external_comment_authors",
    write: (f) =>
      Prisma.sql`UPDATE external_comment_authors SET display_name = 'Renamed' WHERE id = ${f.externalAuthorId}::uuid`,
  },
  {
    table: "github_installations",
    write: (f) =>
      Prisma.sql`UPDATE github_installations SET status = 'SUSPENDED' WHERE id = ${f.installationId}::uuid`,
  },
  {
    table: "github_installation_repositories",
    write: (f) =>
      Prisma.sql`UPDATE github_installation_repositories SET full_name = 'acme/renamed' WHERE id = ${f.repositoryId}::uuid`,
  },
];

describeIfDb("ISS-13638 projection dropped (ISS-13964 P9a, P10)", () => {
  it("leaves no trigger calling branch_list_projection_invalidate, and no such function", async () => {
    const [catalog] = await withDb(
      (db) => db.$queryRaw<{ triggers: string[]; functions: string[] }[]>`
        SELECT
          ARRAY(
            SELECT c.relname || '.' || t.tgname
            FROM pg_trigger t
            INNER JOIN pg_class c ON c.oid = t.tgrelid
            INNER JOIN pg_proc p ON p.oid = t.tgfoid
            WHERE NOT t.tgisinternal
              AND (p.proname = 'branch_list_projection_invalidate'
                OR t.tgname LIKE 'branch_list_projection_invalidate_%')
            ORDER BY 1
          ) AS triggers,
          ARRAY(
            SELECT n.nspname || '.' || p.proname
            FROM pg_proc p
            INNER JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE p.proname = 'branch_list_projection_invalidate'
            ORDER BY 1
          ) AS functions
      `
    );
    expect(catalog?.triggers).toEqual([]);
    expect(catalog?.functions).toEqual([]);
  });

  it("leaves no branch_list_projection table, index or sequence", async () => {
    const relations = await withDb(
      (db) => db.$queryRaw<{ name: string }[]>`
        SELECT relname AS name
        FROM pg_class
        WHERE relname LIKE 'branch_list_projection%'
        ORDER BY 1
      `
    );
    expect(relations).toEqual([]);
  });

  it("writes to every table the ISS-13638 migration put triggers on", () => {
    const sourceTables = new Set(
      [
        ...readFileSync(SOURCE_MIGRATION, "utf8").matchAll(
          CREATE_TRIGGER_TABLE_G
        ),
      ].map((match) => match[1])
    );
    expect(sourceTables.size).toBe(21);
    expect(WRITE_CASES.map((writeCase) => writeCase.table).sort()).toEqual(
      [...sourceTables].sort()
    );
  });

  for (const writeCase of WRITE_CASES) {
    it(`${writeCase.table} takes a write`, async () => {
      const fixture = await seedFixture();
      const written = await withDb((db) =>
        db.$executeRaw(writeCase.write(fixture))
      );
      expect(written).toBeGreaterThan(0);
    });
  }
});

async function seedFixture(): Promise<Fixture> {
  const organizationId = await committedOrganizations.create();
  await seedCorpus(organizationId, [
    {
      branchName: "target",
      sessions: 1,
      pullRequest: { state: GitHubPRState.Open },
      fileChanges: [[1, 1]],
      tagNames: ["target-tag"],
      lastActiveMinutesAgo: 5,
    },
  ]);
  const secondUser = await createTestUser(organizationId);
  return withDb(async (db) => {
    const { artifactId: branchId } = await db.branchDetail.findFirstOrThrow({
      where: { organizationId, branchName: "target" },
      select: { artifactId: true },
    });
    const link = await db.artifactLink.findFirstOrThrow({
      where: { organizationId, targetId: branchId },
      select: { sourceId: true },
    });
    const session = await db.artifact.findFirstOrThrow({
      where: { id: link.sourceId },
      select: { createdById: true },
    });
    const pullRequest = await db.pullRequestDetail.findFirstOrThrow({
      where: { organizationId, branchArtifactId: branchId },
      select: { id: true },
    });
    const tag = await db.tag.findFirstOrThrow({
      where: { organizationId, name: "target-tag" },
      select: { id: true },
    });
    const ids = {
      githubThreadId: uuidv7(),
      githubCommentId: uuidv7(),
      sessionThreadId: uuidv7(),
      externalAuthorId: uuidv7(),
      installationId: uuidv7(),
      repositoryId: uuidv7(),
    };
    const firstUserId = session.createdById ?? secondUser.id;
    await db.$executeRaw`
      INSERT INTO comment_threads (id, organization_id, artifact_id, source, updated_at) VALUES
        (${ids.githubThreadId}::uuid, ${organizationId}::uuid, ${branchId}::uuid, 'GITHUB', now()),
        (${ids.sessionThreadId}::uuid, ${organizationId}::uuid, ${link.sourceId}::uuid, 'NATIVE', now())`;
    await db.$executeRaw`
      INSERT INTO comments (id, thread_id, author_id, body, body_format, updated_at)
      VALUES (${ids.githubCommentId}::uuid, ${ids.githubThreadId}::uuid, ${firstUserId}::uuid, '{}'::jsonb, 'MARKDOWN', now())`;
    await db.$executeRaw`
      INSERT INTO external_comment_authors (id, organization_id, provider, provider_user_id, provider_login, normalized_provider_login, user_id, updated_at)
      VALUES (${ids.externalAuthorId}::uuid, ${organizationId}::uuid, 'GITHUB', '4242', 'octo', 'octo', ${secondUser.id}::uuid, now())`;
    await db.$executeRaw`
      INSERT INTO github_comment_thread_projections (thread_id, branch_artifact_id, pull_request_detail_id, thread_kind)
      VALUES (${ids.githubThreadId}::uuid, ${branchId}::uuid, ${pullRequest.id}::uuid, 'ISSUE_COMMENT')`;
    await db.$executeRaw`
      INSERT INTO github_comment_projections (comment_id, thread_id, external_author_id)
      VALUES (${ids.githubCommentId}::uuid, ${ids.githubThreadId}::uuid, ${ids.externalAuthorId}::uuid)`;
    await db.$executeRaw`
      INSERT INTO github_installations (id, organization_id, installation_id, account_login, account_type, account_id, sender_login, sender_id, status, updated_at)
      VALUES (${ids.installationId}::uuid, ${organizationId}::uuid, ${uuidv7()}, 'acme', 'Organization', '1', 'octo', '4242', 'ACTIVE', now())`;
    await db.$executeRaw`
      INSERT INTO github_installation_repositories (id, installation_id, github_repo_id, full_name, name, owner, private, updated_at)
      VALUES (${ids.repositoryId}::uuid, ${ids.installationId}::uuid, ${uuidv7()}, 'acme/widgets', 'widgets', 'acme', false, now())`;
    return {
      organizationId,
      branchId,
      sessionId: link.sourceId,
      pullRequestId: pullRequest.id,
      firstUserId,
      secondUserId: secondUser.id,
      tagId: tag.id,
      ...ids,
    };
  });
}
