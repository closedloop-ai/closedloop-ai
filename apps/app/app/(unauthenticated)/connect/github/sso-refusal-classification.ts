import type { GitHubClerkLinkClientFailureReport } from "@repo/api/src/types/github";
import { GitHubClerkLinkClientFailureStage } from "@repo/api/src/types/github";
import { readClerkErrorCode } from "./clerk-error-code";

export function classifySsoRefusal(
  error: unknown
): GitHubClerkLinkClientFailureReport {
  const report: GitHubClerkLinkClientFailureReport = {
    stage: GitHubClerkLinkClientFailureStage.SignUpHandoffRefused,
  };
  const code = readClerkErrorCode(error);
  if (code !== null) {
    report.clerkErrorCode = code;
  }
  return report;
}
