import { artifactLinkId } from "../collectors/parsing/artifact-ref-record.js";
import {
  ArtifactKind,
  artifactIdFromIdentityKey,
  computeIdentityKey,
} from "../enrichment/identity-key.js";
import { BRANCH_WRITE_METHOD_VALUES, sqlStringList } from "./db-constants.js";
import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";

export const BRANCH_AUTHORING_RELATION = "created";
export const PR_WORKSPACE_RELATION = "workspace";
export const BRANCH_PR_ASSOCIATION_METHOD = "branch_pr_association";

export const BRANCH_CREATED_RELATION_MIN_VERSION = 7;

export function branchAuthoringEvidenceSql(alias: string): string {
  return `(${alias}.relation = '${BRANCH_AUTHORING_RELATION}'
     OR (${alias}.extractor_version < ${BRANCH_CREATED_RELATION_MIN_VERSION}
         AND ${alias}.method IN (${sqlStringList(BRANCH_WRITE_METHOD_VALUES)})))`;
}

type BranchArtifactRef = {
  id: string;
  branch_name: string | null;
  git_dir: string | null;
};

export async function linkBranchSessionsToPr(
  prisma: DesktopPrisma,
  branchArt: BranchArtifactRef,
  prNumber: number,
  repoFullName: string
): Promise<void> {
  const identityKey = computeIdentityKey({
    kind: ArtifactKind.PullRequest,
    repoFullName,
    prNumber,
  });
  const artifactId = artifactIdFromIdentityKey(identityKey);
  const now = new Date().toISOString();

  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO artifacts
         (id, identity_key, kind, repo_full_name, pr_number, branch_name,
          git_dir, created_at, last_seen_at)
       VALUES ($1,$2,'pull_request',$3,$4,$5,$6,$7,$7)
       ON CONFLICT(id) DO UPDATE SET
         last_seen_at = EXCLUDED.last_seen_at,
         branch_name = COALESCE(artifacts.branch_name, EXCLUDED.branch_name),
         git_dir = COALESCE(artifacts.git_dir, EXCLUDED.git_dir)
       WHERE artifacts.identity_key = EXCLUDED.identity_key`,
      artifactId,
      identityKey,
      repoFullName,
      prNumber,
      branchArt.branch_name,
      branchArt.git_dir,
      now
    )
  );

  const branchSessions = await prisma.client.$queryRawUnsafe<
    { session_id: string }[]
  >(
    `SELECT DISTINCT link.session_id
       FROM session_artifact_links link
       WHERE link.artifact_id = $1
         AND ${branchAuthoringEvidenceSql("link")}`,
    branchArt.id
  );
  for (const { session_id: sessionId } of branchSessions) {
    const linkId = artifactLinkId(
      sessionId,
      ArtifactKind.PullRequest,
      identityKey,
      PR_WORKSPACE_RELATION
    );
    await prisma.write((client) =>
      client.sessionArtifactLink.upsert({
        where: {
          sessionId_artifactId_relation: {
            sessionId,
            artifactId,
            relation: PR_WORKSPACE_RELATION,
          },
        },
        create: {
          id: linkId,
          sessionId,
          artifactId,
          relation: PR_WORKSPACE_RELATION,
          method: BRANCH_PR_ASSOCIATION_METHOD,
          evidence: "{}",
          isPrimary: false,
          status: "candidate",
          extractorVersion: 1,
          observedAt: now,
          createdAt: now,
        },
        update: {},
        select: { id: true },
      })
    );
  }
}

export async function removeUnauthoredBranchPrLinks(
  prisma: DesktopPrisma,
  log: (msg: string) => void
): Promise<number> {
  try {
    const removed = await prisma.write((client) =>
      client.$executeRawUnsafe(
        `DELETE FROM session_artifact_links
         WHERE id IN (
           SELECT link.id
           FROM session_artifact_links link
           JOIN artifacts pr_art ON pr_art.id = link.artifact_id
             AND pr_art.kind = 'pull_request'
           WHERE link.relation = '${PR_WORKSPACE_RELATION}'
             AND link.method = '${BRANCH_PR_ASSOCIATION_METHOD}'
             AND NOT EXISTS (
               SELECT 1
               FROM session_artifact_links created_link
               JOIN artifacts branch ON branch.id = created_link.artifact_id
                 AND branch.kind = 'branch'
                 AND branch.repo_full_name IS NOT NULL
               JOIN pull_requests pr
                 ON pr.repo_full_name = branch.repo_full_name
                 AND pr.branch_name = branch.branch_name
                 AND pr.repo_full_name = pr_art.repo_full_name
                 AND pr.pr_number = pr_art.pr_number
               WHERE created_link.session_id = link.session_id
                 AND ${branchAuthoringEvidenceSql("created_link")}
             )
         )`
      )
    );
    if (removed > 0) {
      log(
        `branch→PR link remediation: removed ${removed} unauthored association(s)`
      );
    }
    return removed;
  } catch (e) {
    log(
      `branch→PR link remediation failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return 0;
  }
}

export async function propagateBranchPrLinks(
  tx: Prisma.TransactionClient,
  sessionId: string,
  now: string
): Promise<void> {
  const prArtifacts = await tx.$queryRawUnsafe<
    { pr_id: string; identity_key: string }[]
  >(
    `SELECT DISTINCT pr_art.id AS pr_id, pr_art.identity_key
     FROM session_artifact_links sal
     JOIN artifacts branch ON sal.artifact_id = branch.id
       AND branch.kind = 'branch'
       AND branch.repo_full_name IS NOT NULL
       AND ${branchAuthoringEvidenceSql("sal")}
     JOIN pull_requests pr ON pr.repo_full_name = branch.repo_full_name
       AND pr.branch_name = branch.branch_name
       AND pr.pr_number IS NOT NULL
     JOIN artifacts pr_art ON pr_art.kind = 'pull_request'
       AND pr_art.repo_full_name = pr.repo_full_name
       AND pr_art.pr_number = pr.pr_number
     WHERE sal.session_id = $1
       AND NOT EXISTS (
         SELECT 1 FROM session_artifact_links ex
         WHERE ex.session_id = $1 AND ex.artifact_id = pr_art.id
           AND ex.relation = '${PR_WORKSPACE_RELATION}'
       )`,
    sessionId
  );

  for (const row of prArtifacts) {
    try {
      const linkId = artifactLinkId(
        sessionId,
        "pull_request",
        row.identity_key,
        PR_WORKSPACE_RELATION
      );
      await tx.$executeRawUnsafe(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, is_primary,
            status, extractor_version, observed_at, created_at)
         VALUES ($1,$2,$3,'${PR_WORKSPACE_RELATION}','${BRANCH_PR_ASSOCIATION_METHOD}','{}',0,
                 'candidate',1,$4,$4)
         ON CONFLICT(session_id, artifact_id, relation) DO NOTHING`,
        linkId,
        sessionId,
        row.pr_id,
        now
      );
    } catch {}
  }
}
