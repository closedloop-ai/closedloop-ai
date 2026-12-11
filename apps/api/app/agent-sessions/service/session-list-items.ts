import type { CanonicalAgentSessionListItem } from "@repo/api/src/types/agent-session-list-contract";
import { sessionTranscriptGroupKey } from "../transcript-availability";
import { loadListCommentCounts } from "./list-comment-counts";
import { loadListCustomFieldValues } from "./list-custom-field-values";
import { loadListTranscriptVerdicts } from "./list-transcript-dispositions";
import { withLogicalSessionUsageForRecords } from "./logical-session-usage";
import { toSessionListItem } from "./projections";
import type { AgentSessionListRecord, SessionListInput } from "./records";

export async function projectSessionListItems(
  input: Pick<SessionListInput, "organizationId" | "tagPermissions">,
  pageRecords: readonly AgentSessionListRecord[]
): Promise<CanonicalAgentSessionListItem[]> {
  const records = await withLogicalSessionUsageForRecords(
    input.organizationId,
    pageRecords
  );
  const transcriptVerdictByKey = await loadListTranscriptVerdicts(
    input.organizationId,
    records
  );
  const sessionIds = records.map((item) => item.artifactId);
  const [commentCountByArtifactId, customFieldValuesBySessionId] =
    await Promise.all([
      loadListCommentCounts(input.organizationId, sessionIds),
      loadListCustomFieldValues(input.organizationId, sessionIds),
    ]);
  return records.map((item) =>
    toSessionListItem(
      item,
      transcriptVerdictByKey.get(
        sessionTranscriptGroupKey({
          computeTargetId: item.computeTarget.id,
          externalSessionId: item.externalSessionId,
        })
      ),
      commentCountByArtifactId.get(item.artifactId),
      customFieldValuesBySessionId === null
        ? undefined
        : (customFieldValuesBySessionId.get(item.artifactId) ?? []),
      input.tagPermissions === undefined
        ? undefined
        : {
            organizationId: input.organizationId,
            permissions: input.tagPermissions,
          }
    )
  );
}
