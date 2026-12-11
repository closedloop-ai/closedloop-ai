import { artifactLinkId } from "../collectors/parsing/artifact-ref-record.js";
import {
  BRANCH_PR_ASSOCIATION_METHOD,
  branchAuthoringEvidenceSql,
  PR_WORKSPACE_RELATION,
} from "./branch-pr-attribution.js";
import type { DesktopPrisma } from "./prisma-client.js";

export const COMMIT_SHA_CORRELATION_METHOD = "commit_sha_correlation";

export const NORMALIZED_PR_LINK_METHOD = "normalized_pr";

export async function propagateAllBranchPrLinks(
  prisma: DesktopPrisma,
  log: (msg: string) => void
): Promise<number> {
  try {
    const missing = await prisma.client.$queryRawUnsafe<
      {
        session_id: string;
        pr_artifact_id: string;
        identity_key: string;
      }[]
    >(
      `SELECT DISTINCT
           sal.session_id,
           pr_art.id AS pr_artifact_id,
           pr_art.identity_key
         FROM session_artifact_links sal
         -- FEA-4377 authoring-evidence gate (see branch-pr-attribution.ts SSOT):
         -- only a relation='created' branch-link (git_push/git_commit/
         -- gh_pr_create) may feed PR attribution; a relation='workspace' link is
         -- the stale CWD gitBranch the FEA-2531 invariant forbids attributing by.
         -- The predicate also admits the pre-v7 write-method workspace fallback
         -- (transcript-gone old rows never re-derived to 'created'). Stale links
         -- minted before this gate are swept by removeUnauthoredBranchPrLinks.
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
         WHERE NOT EXISTS (
           SELECT 1 FROM session_artifact_links ex
           WHERE ex.session_id = sal.session_id AND ex.artifact_id = pr_art.id
             AND ex.relation = '${PR_WORKSPACE_RELATION}'
         )`
    );
    if (missing.length === 0) {
      return 0;
    }
    const now = new Date().toISOString();
    let linked = 0;
    for (const m of missing) {
      const linkId = artifactLinkId(
        m.session_id,
        "pull_request",
        m.identity_key,
        PR_WORKSPACE_RELATION
      );
      try {
        linked += await prisma.write((client) =>
          client.$executeRawUnsafe(
            `INSERT INTO session_artifact_links
             (id, session_id, artifact_id, relation, method, evidence, is_primary,
              status, extractor_version, observed_at, created_at)
           VALUES ($1, $2, $3, '${PR_WORKSPACE_RELATION}', '${BRANCH_PR_ASSOCIATION_METHOD}', '{}', 0,
                   'candidate', 1, $4, $4)
           ON CONFLICT(session_id, artifact_id, relation) DO NOTHING`,
            linkId,
            m.session_id,
            m.pr_artifact_id,
            now
          )
        );
      } catch (rowError) {
        log(
          `branch→PR link insert failed for session ${m.session_id}: ${rowError instanceof Error ? rowError.message : String(rowError)}`
        );
      }
    }
    if (linked > 0) {
      log(`branch→PR link propagation: linked ${linked} session(s) to PRs`);
    }
    return linked;
  } catch (e) {
    log(
      `branch→PR link propagation failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return 0;
  }
}
