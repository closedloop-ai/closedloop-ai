import { log } from "@repo/observability/log";
import {
  getPrismaDriverAdapterSqlState,
  getPrismaErrorCode,
  getPrismaRawQuerySqlState,
} from "@/lib/db-utils";

export const GITHUB_COMMENT_WRITE_ATTEMPTS = 2;

const RETRYABLE_PRISMA_CODES: ReadonlySet<string> = new Set(["P2002", "P2034"]);
const RETRYABLE_SQL_STATES: ReadonlySet<string> = new Set([
  "23505",
  "40P01",
  "40001",
]);

export async function withGitHubCommentWriteRetry<T>(
  write: () => Promise<T>
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await write();
    } catch (error) {
      if (
        attempt >= GITHUB_COMMENT_WRITE_ATTEMPTS ||
        !isRetryableGitHubCommentWriteError(error)
      ) {
        throw error;
      }
      log.warn("[comments/github] Retrying a conflicted comment write", {
        attempt,
        code: getPrismaErrorCode(error) ?? null,
      });
    }
  }
}

export function isRetryableGitHubCommentWriteError(error: unknown): boolean {
  const code = getPrismaErrorCode(error);
  if (code !== undefined && RETRYABLE_PRISMA_CODES.has(code)) {
    return true;
  }
  const sqlState =
    getPrismaDriverAdapterSqlState(error) ?? getPrismaRawQuerySqlState(error);
  return sqlState !== undefined && RETRYABLE_SQL_STATES.has(sqlState);
}
