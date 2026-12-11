import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import {
  type IndexKeyProjection,
  resolveStoredIndexKey,
} from "@/lib/index-key-projection";
import { acquireSessionAdvisoryLocks } from "./advisory-locks";
import { withProseDerivedPrRefs } from "./artifact-links/prose-pr-refs";
import { acquireSessionPullRequestProviderLocks } from "./artifact-links/session-pull-request-provider-locks";
import type { AgentSessionUpsertTx } from "./records";
import { findSessionDetailByAnyIndexKey } from "./session-detail-lookup";

export type StoredSessionDetail = NonNullable<
  Awaited<ReturnType<typeof findSessionDetailByAnyIndexKey>>["detail"]
>;

export type SessionSliceIdentity = {
  existing: StoredSessionDetail | null;
  externalSessionIdKey: IndexKeyProjection;
};

export async function resolveSessionSliceIdentity(
  tx: AgentSessionUpsertTx,
  input: Readonly<{
    computeTargetId: string;
    organizationId: string;
    session: SyncedAgentSession;
  }>
): Promise<SessionSliceIdentity> {
  await acquireSessionPullRequestProviderLocks(tx, {
    organizationId: input.organizationId,
    artifactRefs: input.session.artifactRefs,
    prRefs: withProseDerivedPrRefs(input.session),
  });
  await acquireSessionAdvisoryLocks(
    tx,
    input.session.externalSessionId,
    IndexKeyOrigin.Wire
  );

  const found = await findSessionDetailByAnyIndexKey(
    tx,
    input.computeTargetId,
    input.session.externalSessionId
  );
  return {
    existing: found.detail,
    externalSessionIdKey: resolveStoredIndexKey(
      input.session.externalSessionId,
      found.storedExternalSessionId
    ),
  };
}
