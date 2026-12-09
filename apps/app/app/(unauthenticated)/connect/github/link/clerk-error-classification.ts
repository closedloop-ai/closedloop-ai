import type { GitHubClerkLinkClientFailureReport } from "@repo/api/src/types/github";
import { GitHubClerkLinkClientFailureStage } from "@repo/api/src/types/github";
import { ApiError } from "@repo/app/shared/api/api-error";
import { isReverificationCancelledError } from "@repo/auth/errors";
import { readClerkErrorCode } from "../clerk-error-code";
import {
  CLERK_LINK_ERROR_DESCRIPTION,
  type ClerkLinkErrorCode,
  GENERIC_FAILURE_DESCRIPTION,
  LINK_THREW_DESCRIPTION,
  type PendingLeg,
  REQUEST_UNANSWERED_DESCRIPTION,
  REVERIFICATION_CANCELLED_DESCRIPTION,
} from "./link-failure-copy";

export type ClerkLinkThrowClassification = {
  readonly description: string;
  readonly report: GitHubClerkLinkClientFailureReport;
};

export function classifyLinkThrow(
  error: unknown,
  leg: PendingLeg
): ClerkLinkThrowClassification {
  if (error instanceof ApiError) {
    return classifyApiError(error, leg);
  }
  if (isReverificationCancelledError(error)) {
    return {
      description: REVERIFICATION_CANCELLED_DESCRIPTION,
      report: {
        stage: GitHubClerkLinkClientFailureStage.ReverificationCancelled,
      },
    };
  }
  const code = readClerkErrorCode(error);
  if (error instanceof ClerkLinkVerificationError) {
    return {
      description: GENERIC_FAILURE_DESCRIPTION,
      report: {
        stage: GitHubClerkLinkClientFailureStage.Threw,
        ...(code === null ? {} : { clerkErrorCode: code }),
      },
    };
  }
  if (code === null) {
    return {
      description: LINK_THREW_DESCRIPTION[leg],
      report: { stage: GitHubClerkLinkClientFailureStage.Threw },
    };
  }
  const recognized = isRecognizedClerkLinkErrorCode(code)
    ? CLERK_LINK_ERROR_DESCRIPTION[code]
    : null;
  return {
    description: recognized ?? LINK_THREW_DESCRIPTION[leg],
    report: {
      clerkErrorCode: code,
      stage: GitHubClerkLinkClientFailureStage.Threw,
    },
  };
}

function isRecognizedClerkLinkErrorCode(
  code: string
): code is ClerkLinkErrorCode {
  return Object.hasOwn(CLERK_LINK_ERROR_DESCRIPTION, code);
}

function classifyApiError(
  error: ApiError,
  leg: PendingLeg
): ClerkLinkThrowClassification {
  const report: GitHubClerkLinkClientFailureReport = {
    apiErrorStatus: error.status,
    stage: GitHubClerkLinkClientFailureStage.Threw,
  };
  if (error.code !== undefined) {
    report.apiErrorCode = error.code;
  }
  return {
    description: error.isTimeout()
      ? REQUEST_UNANSWERED_DESCRIPTION[leg]
      : LINK_THREW_DESCRIPTION[leg],
    report,
  };
}

export class ClerkLinkVerificationError extends Error {
  readonly errors: unknown[];

  constructor(error: unknown) {
    super("GitHub external-account verification failed");
    this.errors = [error];
  }
}
