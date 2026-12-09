import {
  ArtifactRefRelation,
  PROSE_MENTION_REF_METHODS,
} from "@repo/api/src/types/session-artifact-link";
import { sqlStringList } from "./db-constants.js";
import type { DesktopPrismaReader } from "./prisma-client.js";

export const NON_DELIVERY_ID_INLINE_CAP = 2000;

const INLINE_SAFE_ARTIFACT_ID = /^[\w.-]+$/;

function isInlineSafeArtifactId(id: string): boolean {
  return INLINE_SAFE_ARTIFACT_ID.test(id);
}

const NON_DELIVERY_LINK_PREDICATE = `(relation = '${ArtifactRefRelation.Reviewed}' OR method IN (${sqlStringList([...PROSE_MENTION_REF_METHODS])}))`;

const NON_DELIVERY_ONLY_ARTIFACT_IDS_SQL = `SELECT artifact_id FROM session_artifact_links
             GROUP BY artifact_id
             HAVING SUM(CASE WHEN ${NON_DELIVERY_LINK_PREDICATE} THEN 1 ELSE 0 END) > 0
                AND SUM(CASE WHEN ${NON_DELIVERY_LINK_PREDICATE} THEN 0 ELSE 1 END) = 0`;

export async function resolveNonDeliveryOnlyArtifactIds(
  reader: DesktopPrismaReader
): Promise<string[]> {
  const rows = await reader.$queryRawUnsafe<{ artifact_id: string }[]>(
    NON_DELIVERY_ONLY_ARTIFACT_IDS_SQL
  );
  return rows.map((row) => row.artifact_id);
}

export function excludeNonDeliveryOnlyArtifacts(
  column: string,
  ids: readonly string[],
  cap: number = NON_DELIVERY_ID_INLINE_CAP
): string {
  if (ids.length === 0) {
    return "1 = 1";
  }
  if (ids.length > cap || !ids.every(isInlineSafeArtifactId)) {
    return `${column} NOT IN (${NON_DELIVERY_ONLY_ARTIFACT_IDS_SQL})`;
  }
  return `${column} NOT IN (${sqlStringList(ids)})`;
}
