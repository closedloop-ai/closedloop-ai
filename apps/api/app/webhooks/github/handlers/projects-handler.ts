import { NextResponse } from "next/server";
import { githubProjectWebhookService } from "@/app/integrations/github/issue-sync/project-webhook-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";

export async function handleProjects(raw: unknown) {
  const organizationId = await githubProjectWebhookService.enqueue(raw);
  if (organizationId) {
    scheduleGitHubIssueSync(organizationId);
  }
  return NextResponse.json({ ok: true });
}
