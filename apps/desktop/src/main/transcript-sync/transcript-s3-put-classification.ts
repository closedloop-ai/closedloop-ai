import { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { SyncFailureClass } from "../../shared/sync-failure-classification.js";

export const S3PutFailureClass = {
  Environmental: SyncFailureClass.Environmental,
  Item: SyncFailureClass.Item,
} as const;
export type S3PutFailureClass =
  (typeof S3PutFailureClass)[keyof typeof S3PutFailureClass];

const S3ItemErrorCode = {
  EntityTooLarge: "EntityTooLarge",
  KeyTooLongError: "KeyTooLongError",
} as const;
type S3ItemErrorCode = (typeof S3ItemErrorCode)[keyof typeof S3ItemErrorCode];

const S3_CODE_REFINABLE_STATUSES: ReadonlySet<number> = new Set([400, 403]);

const S3_ITEM_REASONS: Record<S3ItemErrorCode, SyncReason> = {
  [S3ItemErrorCode.EntityTooLarge]: SyncReason.LocallyOversized,
  [S3ItemErrorCode.KeyTooLongError]: SyncReason.ValidationFailed,
};

const S3_ITEM_LOOKUP: ReadonlyMap<string, SyncReason> = new Map(
  Object.entries(S3_ITEM_REASONS)
);

const S3_ENVIRONMENTAL_REASONS: ReadonlyMap<string, SyncReason> = new Map([
  ["AccessDenied", SyncReason.Unauthenticated],
  ["ExpiredToken", SyncReason.Unauthenticated],
  ["InvalidAccessKeyId", SyncReason.Unauthenticated],
  ["RequestTimeTooSkewed", SyncReason.Unauthenticated],
  ["SignatureDoesNotMatch", SyncReason.Unauthenticated],
  ["IncompleteBody", SyncReason.TransportTimeout],
  ["RequestTimeout", SyncReason.TransportTimeout],
]);

function isS3CodeRefinable(status: number | undefined): boolean {
  return status !== undefined && S3_CODE_REFINABLE_STATUSES.has(status);
}

export function classifyS3PutFailure(
  status: number | undefined,
  code: string | undefined
): S3PutFailureClass | undefined {
  if (!isS3CodeRefinable(status)) {
    return undefined;
  }
  return code !== undefined && S3_ITEM_LOOKUP.has(code)
    ? S3PutFailureClass.Item
    : S3PutFailureClass.Environmental;
}

export function s3PutSyncReason(
  status: number | undefined,
  code: string | undefined
): SyncReason | undefined {
  if (!isS3CodeRefinable(status)) {
    return undefined;
  }
  if (code === undefined) {
    return SyncReason.TransportError;
  }
  return (
    S3_ITEM_LOOKUP.get(code) ??
    S3_ENVIRONMENTAL_REASONS.get(code) ??
    SyncReason.TransportError
  );
}
