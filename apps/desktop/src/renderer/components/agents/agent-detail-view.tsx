import { AgentDetail } from "@repo/app/agents/components/workspace/agent-detail";
import { useAgentComponentDetail } from "@repo/app/agents/hooks/use-agent-component-detail";
import { usePublishDetailTitle } from "../../navigation/detail-title-context";
import { desktopSessionDetailHref } from "../../shared-agent-sessions/session-hrefs";
import { DefinitionInstallControl } from "./definition-install-control";
import { OptimizationAnalyticsPanel } from "./optimization-analytics-panel";

function analyticsKeyFromSlug(slug: string): string {
  const sep = slug.indexOf("::");
  return sep === -1 ? slug : slug.slice(sep + 2);
}

export function AgentDetailView({
  agentSlug,
  backHref,
}: {
  agentSlug: string;
  backHref: string;
}) {
  return <AgentDetailViewContent agentSlug={agentSlug} backHref={backHref} />;
}

function AgentDetailViewContent({
  agentSlug,
  backHref,
}: {
  agentSlug: string;
  backHref: string;
}) {
  const detailQuery = useAgentComponentDetail(agentSlug);
  const detail = detailQuery.data;

  usePublishDetailTitle(
    `agent:${agentSlug}`,
    detail?.name ?? null,
    !detailQuery.isLoading
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <AgentDetail
        analytics={(detail) => (
          <OptimizationAnalyticsPanel
            target={{
              kind: detail.kind,
              key: detail.analyticsKey ?? analyticsKeyFromSlug(agentSlug),
              name: detail.name,
              fingerprint: detail.analyticsFingerprint,
              shortFingerprint: detail.analyticsFingerprint
                ? detail.fingerprint
                : undefined,
            }}
          />
        )}
        backHref={backHref}
        getSessionHref={desktopSessionDetailHref}
        revisionActions={(component, revision) => (
          <DefinitionInstallControl component={component} revision={revision} />
        )}
        slug={agentSlug}
      />
    </div>
  );
}
