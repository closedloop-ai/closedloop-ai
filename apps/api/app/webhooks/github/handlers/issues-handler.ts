import { NextResponse } from "next/server";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import { githubIssueSyncWebhookService } from "@/app/integrations/github/issue-sync/webhook-service";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";

export async function handleIssues(
  raw: unknown,
  observation?: GitHubWebhookObservationContext
) {
  const organizationId = await githubIssueSyncWebhookService.enqueue(
    raw,
    observation?.deliveryId ?? null
  );
  if (!organizationId) {
    return NextResponse.json({
      ok: true,
      message: "No matching issue sync repository",
    });
  }
  scheduleGitHubIssueSync(organizationId);
  return NextResponse.json({ ok: true, message: "Issue refresh queued" });
}
