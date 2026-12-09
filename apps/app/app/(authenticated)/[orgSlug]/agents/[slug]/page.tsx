import {
  CONTENT_HASH_CRUMB_FALLBACK,
  normalizeAgentSlug,
} from "@repo/app/agents/lib/agent-slug-label";
import { AGENTS_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { Metadata } from "next";
import { FeatureFlagRouteGate } from "@/components/feature-flag-route-gate";
import { RouteChromeFallback } from "@/components/route-chrome-fallback";
import { AgentDetailHeader } from "./agent-detail-header";
import { WebAgentDetail } from "./web-agent-detail";

type AgentDetailPageProps = {
  params: Promise<{ orgSlug: string; slug: string }>;
};

export const metadata: Metadata = {
  title: "Agent Detail",
  description: "View and edit agent details",
};

export default async function AgentDetailPage({
  params,
}: AgentDetailPageProps) {
  const { orgSlug, slug: rawSlug } = await params;
  const slug = normalizeAgentSlug(rawSlug);

  return (
    <FeatureFlagRouteGate
      flag={AGENTS_NAV_FEATURE_FLAG_KEY}
      pending={
        <RouteChromeFallback
          breadcrumbs={[
            { href: `/${orgSlug}/agents`, label: "Agents" },
            { label: CONTENT_HASH_CRUMB_FALLBACK },
          ]}
        />
      }
    >
      <AgentDetailHeader orgSlug={orgSlug} slug={slug} />
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <WebAgentDetail orgSlug={orgSlug} slug={slug} />
      </div>
    </FeatureFlagRouteGate>
  );
}
