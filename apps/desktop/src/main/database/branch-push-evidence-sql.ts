import { BRANCH_PUSH_METHOD_VALUES, sqlStringList } from "./db-constants.js";

export const BRANCH_PUSH_METHOD_SQL = sqlStringList(BRANCH_PUSH_METHOD_VALUES);

export function branchPushEvidenceSql(artifactAlias: string): string {
  return `(${artifactAlias}.first_pushed_at IS NOT NULL OR EXISTS (
        SELECT 1 FROM session_artifact_links sal_push
        WHERE sal_push.artifact_id = ${artifactAlias}.id
          AND sal_push.method IN (${BRANCH_PUSH_METHOD_SQL})
      ))`;
}
