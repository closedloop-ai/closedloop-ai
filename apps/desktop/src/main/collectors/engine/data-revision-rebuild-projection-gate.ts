import { truncateUtf8 } from "@closedloop-ai/loops-api/observability/truncate-utf8";
import { isDbStoreOpDeadlineError } from "../../../shared/db-store-op-deadline-error.js";
import {
  DerivedProjectionPromotionOutcome,
  type DerivedProjectionRevisionStore,
  promoteDerivedProjection,
} from "../../database/derived-projection-promotion.js";
import type { ProjectionTarget } from "../../database/derived-projection-revision.js";
import { canReplaceSessionProjection } from "../../database/session-projection-replaceability.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import type { Harness, NormalizedSession } from "../types.js";
import type { DataRevisionRebuildDatabase } from "./data-revision-rebuild.js";
import { boundedDiagnosticText } from "./historical-parse-worker-diagnostics.js";
import {
  currentSessionProjectionRevision,
  SESSION_PROJECTION_VALIDATORS,
} from "./session-projection-gate.js";

export type SessionProjectionGateDatabase = Pick<
  DataRevisionRebuildDatabase,
  | "claimProjectionCandidate"
  | "rebuildSessionFromParse"
  | "releaseProjectionCandidate"
>;

export type SessionProjectionResult = Awaited<
  ReturnType<DataRevisionRebuildDatabase["rebuildSessionFromParse"]>
>;

export type SessionProjectionPromotionOutcome = {
  readonly result: SessionProjectionResult;
  readonly rejectedBy?: ProjectionTarget;
};

export async function promoteSessionProjection(
  harness: Harness,
  session: NormalizedSession,
  db: SessionProjectionGateDatabase,
  log: (message: string) => void,
  parsePolicy: ParsePolicy
): Promise<SessionProjectionPromotionOutcome> {
  const promotion = await promoteDerivedProjection<
    NormalizedSession,
    SessionProjectionResult
  >({
    recordKey: session.sessionId,
    revision: currentSessionProjectionRevision(parsePolicy),
    store: projectionRevisionStore(db),
    buildCandidate: () =>
      canReplaceSessionProjection(session) ? session : null,
    validators: SESSION_PROJECTION_VALIDATORS,
    promote: (candidate, revision) =>
      db
        .rebuildSessionFromParse(candidate, harness, revision, parsePolicy)
        .catch((error: unknown) => {
          if (!isDbStoreOpDeadlineError(error)) {
            throw error;
          }
          log(
            `data-revision rebuild [${harness}]: storeOpDeadline=${diagnostic(candidate.sessionId, MAX_LOGGED_IDENTIFIER_BYTES)} ${diagnostic(describe(error), MAX_LOGGED_REASON_BYTES)}`
          );
          return NOT_REBUILT;
        }),
    log,
  });
  if (promotion.outcome === DerivedProjectionPromotionOutcome.Promoted) {
    return { result: promotion.promoted ?? NOT_REBUILT };
  }
  if (
    promotion.outcome === DerivedProjectionPromotionOutcome.CandidateRejected
  ) {
    log(
      `data-revision rebuild [${harness}]: projectionRejected=${diagnostic(session.sessionId, MAX_LOGGED_IDENTIFIER_BYTES)} target=${promotion.rejectedBy} ${diagnostic(promotion.reason ?? "", MAX_LOGGED_REASON_BYTES)}`
    );
    return { result: NOT_REBUILT, rejectedBy: promotion.rejectedBy };
  }
  log(
    `data-revision rebuild [${harness}]: projectionCandidateUnusable=${diagnostic(session.sessionId, MAX_LOGGED_IDENTIFIER_BYTES)} ${diagnostic(describe(promotion.error), MAX_LOGGED_REASON_BYTES)}`
  );
  return { result: NOT_REBUILT };
}

function projectionRevisionStore(
  db: SessionProjectionGateDatabase
): DerivedProjectionRevisionStore | undefined {
  if (!hasProjectionMarkers(db)) {
    return undefined;
  }
  return {
    claimCandidate: (recordKey, revision) =>
      db.claimProjectionCandidate(recordKey, revision),
    releaseCandidate: (recordKey) => db.releaseProjectionCandidate(recordKey),
  };
}

type MarkerCapableDatabase = SessionProjectionGateDatabase &
  Required<
    Pick<
      SessionProjectionGateDatabase,
      "claimProjectionCandidate" | "releaseProjectionCandidate"
    >
  >;

function hasProjectionMarkers(
  db: SessionProjectionGateDatabase
): db is MarkerCapableDatabase {
  return Boolean(db.claimProjectionCandidate && db.releaseProjectionCandidate);
}

function describe(error: unknown): string {
  if (error === undefined) {
    return "";
  }
  return error instanceof Error ? error.message : String(error);
}

const NOT_REBUILT = { rebuilt: false, activeRace: false } as const;

function diagnostic(value: string, maxBytes: number): string {
  return truncateUtf8(boundedDiagnosticText(value), maxBytes);
}

const MAX_LOGGED_IDENTIFIER_BYTES = 256;

const MAX_LOGGED_REASON_BYTES = 2048;
