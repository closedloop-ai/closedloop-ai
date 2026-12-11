"use client";

import { useAgentComponentDetail } from "@repo/app/agents/hooks/use-agent-component-detail";
import { agentBreadcrumbLabel } from "@repo/app/agents/lib/agent-slug-label";
import { useDocumentTitle } from "@repo/app/shared/hooks/use-document-title";
import { Header } from "@/app/(authenticated)/components/header";

export function AgentDetailHeader({
  orgSlug,
  slug,
}: {
  orgSlug: string;
  slug: string;
}) {
  const { data } = useAgentComponentDetail(slug);
  const label = agentBreadcrumbLabel(slug, data?.name);
  useDocumentTitle(label);

  return (
    <Header
      breadcrumbs={[
        { href: `/${orgSlug}/agents`, label: "Agentic Components" },
        { label },
      ]}
      suppressPageHeading
    />
  );
}
