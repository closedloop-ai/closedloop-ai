import { ApiError } from "@repo/app/shared/api/api-error";

export const BranchDetailErrorKind = {
  NotPresent: "not-present",
  ProviderError: "provider-error",
} as const;
export type BranchDetailErrorKind =
  (typeof BranchDetailErrorKind)[keyof typeof BranchDetailErrorKind];

export function classifyBranchDetailError(
  error: unknown
): BranchDetailErrorKind {
  return error instanceof ApiError && error.isNotFound()
    ? BranchDetailErrorKind.NotPresent
    : BranchDetailErrorKind.ProviderError;
}
