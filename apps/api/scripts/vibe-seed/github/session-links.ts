import type { DesktopAgentSessionsAck } from "@repo/api/src/types/agent-session";
import { handleDesktopAgentSessionsEvent } from "@/lib/desktop-agent-sessions-handler";
import { isRecord } from "@/lib/type-guards";
import {
  retryUnacknowledgedSessions,
  StallPolicy,
} from "../core/acknowledgement-retry";
import { ingestGoldenCorpus } from "../core/golden-import";
import { seedPersonOwners } from "../core/session-owners";
import type { VibeSeedContext } from "../stage";
import { pullRequestFactsLookup, readGoldenGitHubCorpus } from "./corpus";
import { ensureSeededRepositories } from "./repositories";
import { buildGoldenSessionRefs, type GoldenSessionRefs } from "./store-refs";

export async function linkGoldenSessionsToBranches(
  context: VibeSeedContext
): Promise<void> {
  await ensureSeededRepositories(context);
  const corpus = readGoldenGitHubCorpus(context);
  const refsBySession = buildGoldenSessionRefs(
    corpus.links,
    pullRequestFactsLookup(corpus)
  );
  const fold = retryUnacknowledgedSessions(
    handleDesktopAgentSessionsEvent,
    context.log,
    StallPolicy.Fail
  );
  const summary = await ingestGoldenCorpus(
    {
      storePath: corpus.storePath,
      organizationId: context.organizationId,
      resolveOwner: seedPersonOwners(context),
      shift: { shiftMs: context.corpusShiftMs, nowMs: context.now.getTime() },
      log: context.log,
    },
    {
      handle: (payload, handlerContext, deps) =>
        deliverWithRefs(payload, refsBySession, (withRefs) =>
          fold(withRefs, handlerContext, deps)
        ),
    }
  );
  if (summary.sessionsPersisted < refsBySession.size) {
    throw new Error(
      `only ${summary.sessionsPersisted} of ${refsBySession.size} linked golden session(s) were persisted on re-delivery`
    );
  }
  context.log(
    `re-delivered ${refsBySession.size} golden session(s) with branch, pull request, and commit refs; ${Math.max(0, summary.sessionsRead - refsBySession.size)} store session(s) carry none and are not re-sent`
  );
}

export function deliverWithRefs(
  payload: unknown,
  refsBySession: ReadonlyMap<string, GoldenSessionRefs>,
  deliver: (
    payload: Record<string, unknown>
  ) => Promise<DesktopAgentSessionsAck>
): Promise<DesktopAgentSessionsAck> {
  if (!(isRecord(payload) && Array.isArray(payload.sessions))) {
    throw new Error("the golden import handed over a batch without sessions");
  }
  const sessions = payload.sessions.flatMap((session: unknown) => {
    if (!isRecord(session)) {
      return [];
    }
    const refs = refsBySession.get(String(session.externalSessionId));
    return refs === undefined
      ? []
      : [{ ...session, artifactRefs: refs.artifactRefs, prRefs: refs.prRefs }];
  });
  if (sessions.length === 0) {
    return Promise.resolve({ accepted: true, acceptedSessionIds: [] });
  }
  return deliver({ ...payload, sessions, sessionCount: sessions.length });
}
