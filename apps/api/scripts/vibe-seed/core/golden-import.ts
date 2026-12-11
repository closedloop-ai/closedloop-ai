import {
  DEFAULT_BATCH_SIZE,
  ensurePerfComputeTarget,
  type ImportDeps,
  type ImportSummary,
  importSnapshot,
} from "../../perf-import-desktop-snapshot";
import {
  retryUnacknowledgedSessions,
  StallPolicy,
} from "./acknowledgement-retry";
import { readActivityMetricsBySession } from "./activity-metrics";
import {
  type CorpusShift,
  type CorpusShiftTally,
  shiftWireSession,
} from "./corpus-shift";
import {
  type ResolveSessionOwner,
  readSessionsByOwner,
} from "./session-owners";

export const GOLDEN_IMPORT_STEP = "golden-import";

export const GOLDEN_IMPORT_MODELS = [
  "AgentSessionEvent",
  "AgentSessionTokenEvent",
  "AgentSessionTokenUsage",
  "AgentSessionUsageRollup",
  "AgentSessionActivityMetrics",
  "AgentSessionActivitySegment",
  "AgentComponentSessionUsage",
] as const;

export type GoldenImportSummary = {
  readonly sessionsRead: number;
  readonly sessionsPersisted: number;
  readonly rejected: number;
};

export async function ingestGoldenCorpus(
  input: {
    storePath: string;
    organizationId: string;
    resolveOwner: ResolveSessionOwner;
    shift: CorpusShift;
    log: (message: string) => void;
  },
  deps: Pick<ImportDeps, "handle"> = {}
): Promise<GoldenImportSummary> {
  const tally: CorpusShiftTally = { clampedToNow: 0 };
  const activityMetrics = readActivityMetricsBySession(input.storePath);
  const rejections: ImportSummary["rejections"][number][] = [];
  let sessionsRead = 0;
  let sessionsPersisted = 0;
  for (const [login, sessionIds] of readSessionsByOwner(input.storePath)) {
    const owner = await input.resolveOwner(login);
    const identity = {
      organizationId: input.organizationId,
      userId: owner.userId,
    };
    const computeTargetId = await ensurePerfComputeTarget(
      identity,
      owner.machineName
    );
    const summary = await importSnapshot(
      {
        snapshot: input.storePath,
        identity,
        computeTargetId,
        batchSize: DEFAULT_BATCH_SIZE,
      },
      {
        ...(deps.handle
          ? { handle: deps.handle }
          : {
              wrapHandle: (fold) =>
                retryUnacknowledgedSessions(fold, input.log, StallPolicy.Stop),
            }),
        log: input.log,
        includeSession: (id) => sessionIds.has(id),
        transformSession: (session) => {
          const metrics = activityMetrics.get(
            String(session.externalSessionId)
          );
          const shifted = shiftWireSession(session, input.shift, tally);
          return {
            ...shifted,
            ...(metrics === undefined ? {} : { activityMetrics: metrics }),
          };
        },
      }
    );
    sessionsRead += summary.sessionsRead;
    sessionsPersisted += summary.sessionsPersisted;
    rejections.push(...summary.rejections);
  }
  if (!deps.handle) {
    input.log(
      `golden import: ${sessionsPersisted}/${sessionsRead} sessions persisted, shift ${input.shift.shiftMs}ms, ${tally.clampedToNow} timestamp(s) clamped to now`
    );
  }
  if (rejections.length > 0) {
    const reasons = rejections
      .map((rejection) => `${rejection.reason}: ${rejection.detail ?? ""}`)
      .join("; ");
    throw new Error(
      `golden import rejected ${rejections.length} batch(es): ${reasons}`
    );
  }
  return { sessionsRead, sessionsPersisted, rejected: rejections.length };
}
