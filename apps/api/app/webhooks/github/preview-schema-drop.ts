import { sanitizeOperatorMessageFragment } from "@repo/database/scripts/migrate-deploy-recovery";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { PreviewSchemaSourceRepo } from "@/app/preview-schemas/constants";
import { previewSchemaCleanupService } from "@/app/preview-schemas/service";
import { isRetainedEnvironmentBranch } from "@/app/preview-schemas/service/vibe-environment-retention";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

type MaybeDropParams = {
  action: string;
  branch: string | undefined;
  repoFullName: string;
};

export function maybeDropPreviewSchemaOnClose({
  action,
  branch,
  repoFullName,
}: MaybeDropParams): void {
  if (action !== "closed") {
    return;
  }

  if (!branch) {
    return;
  }

  if (isRetainedEnvironmentBranch(branch)) {
    return;
  }

  if (repoFullName !== PreviewSchemaSourceRepo.fullName) {
    log.info(
      "[webhook/github] Skipping schema drop for closed PR — repo not in allowlist",
      { branch, repoFullName, allowedRepo: PreviewSchemaSourceRepo.fullName }
    );
    return;
  }

  waitUntil(
    previewSchemaCleanupService
      .dropSchemaForBranch(branch)
      .then((result) => {
        if (result.error !== null) {
          const detail = sanitizeOperatorMessageFragment(result.error);
          log.error(
            "[webhook/github] dropSchemaForBranch returned error for closed PR",
            {
              branch,
              schemaName: result.schemaName,
              error: detail,
            }
          );
          return notifySlack({
            route: "cleanup-preview-schemas:pr-close",
            message: `dropSchemaForBranch failed for branch \`${branch}\` (schema: \`${result.schemaName}\`): ${detail}`,
            correlationId: buildCorrelationId(),
          }).catch(() => {});
        }
      })
      .catch((err) => {
        const errorMessage = sanitizeOperatorMessageFragment(parseError(err));
        log.error(
          "[webhook/github] Failed to drop preview schema for closed PR",
          { branch, error: errorMessage }
        );
        return notifySlack({
          route: "cleanup-preview-schemas:pr-close",
          message: `Unexpected exception while dropping preview schema for branch \`${branch}\`: ${errorMessage}`,
          correlationId: buildCorrelationId(),
        }).catch(() => {});
      })
  );
}
