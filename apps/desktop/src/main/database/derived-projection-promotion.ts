import type { ProjectionTarget } from "./derived-projection-revision.js";

export const DerivedProjectionPromotionOutcome = {
  Promoted: "promoted",
  CandidateRejected: "candidate_rejected",
  CandidateBuildFailed: "candidate_build_failed",
} as const;
export type DerivedProjectionPromotionOutcome =
  (typeof DerivedProjectionPromotionOutcome)[keyof typeof DerivedProjectionPromotionOutcome];

export type DerivedProjectionValidation =
  | { readonly valid: true }
  | { readonly valid: false; readonly reason: string };

export type DerivedProjectionValidator<TCandidate> = {
  readonly target: ProjectionTarget;
  readonly validate: (candidate: TCandidate) => DerivedProjectionValidation;
};

export type DerivedProjectionRevisionStore = {
  claimCandidate(recordKey: string, revision: string): Promise<void>;
  releaseCandidate(recordKey: string): Promise<void>;
};

export type DerivedProjectionPromotionRequest<TCandidate, TResult> = {
  readonly recordKey: string;
  readonly revision: string | null;
  readonly store?: DerivedProjectionRevisionStore;
  readonly buildCandidate: () => TCandidate | null | Promise<TCandidate | null>;
  readonly validators: readonly DerivedProjectionValidator<TCandidate>[];
  readonly promote: (
    candidate: TCandidate,
    revision: string | null
  ) => Promise<TResult>;
  readonly log?: (message: string) => void;
};

export type DerivedProjectionPromotionResult<TResult> = {
  readonly outcome: DerivedProjectionPromotionOutcome;
  readonly promoted?: TResult;
  readonly rejectedBy?: ProjectionTarget;
  readonly reason?: string;
  readonly error?: unknown;
};

export async function promoteDerivedProjection<TCandidate, TResult>(
  request: DerivedProjectionPromotionRequest<TCandidate, TResult>
): Promise<DerivedProjectionPromotionResult<TResult>> {
  const { recordKey, revision, store, validators, log } = request;
  if (validators.length === 0) {
    throw new Error(
      `promoteDerivedProjection requires at least one target validator (record ${recordKey})`
    );
  }
  await claimQuietly(store, recordKey, revision, log);
  let candidate: TCandidate | null;
  try {
    candidate = await request.buildCandidate();
  } catch (error) {
    await releaseQuietly(store, recordKey, log);
    return {
      outcome: DerivedProjectionPromotionOutcome.CandidateBuildFailed,
      error,
    };
  }
  if (candidate === null || candidate === undefined) {
    await releaseQuietly(store, recordKey, log);
    return { outcome: DerivedProjectionPromotionOutcome.CandidateBuildFailed };
  }
  const refusal = firstRefusal(validators, candidate);
  if (refusal) {
    await releaseQuietly(store, recordKey, log);
    return {
      outcome: DerivedProjectionPromotionOutcome.CandidateRejected,
      rejectedBy: refusal.target,
      reason: refusal.reason,
    };
  }
  const promoted = await request.promote(candidate, revision);
  return {
    outcome: DerivedProjectionPromotionOutcome.Promoted,
    promoted,
  };
}

function firstRefusal<TCandidate>(
  validators: readonly DerivedProjectionValidator<TCandidate>[],
  candidate: TCandidate
): { target: ProjectionTarget; reason: string } | null {
  for (const validator of validators) {
    const verdict = validator.validate(candidate);
    if (!verdict.valid) {
      return { target: validator.target, reason: verdict.reason };
    }
  }
  return null;
}

async function claimQuietly(
  store: DerivedProjectionRevisionStore | undefined,
  recordKey: string,
  revision: string | null,
  log: ((message: string) => void) | undefined
): Promise<void> {
  if (!(store && revision)) {
    return;
  }
  try {
    await store.claimCandidate(recordKey, revision);
  } catch (error) {
    log?.(
      `derived-projection claim failed for ${recordKey}: ${describeError(error)}`
    );
  }
}

async function releaseQuietly(
  store: DerivedProjectionRevisionStore | undefined,
  recordKey: string,
  log: ((message: string) => void) | undefined
): Promise<void> {
  if (!store) {
    return;
  }
  try {
    await store.releaseCandidate(recordKey);
  } catch (error) {
    log?.(
      `derived-projection release failed for ${recordKey}: ${describeError(error)}`
    );
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
