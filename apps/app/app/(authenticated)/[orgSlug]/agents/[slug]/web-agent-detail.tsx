"use client";

import type { AgentComponentDetail } from "@repo/api/src/types/agent-component";
import { AgentDetail } from "@repo/app/agents/components/workspace/agent-detail";
import { TokenTrendChart } from "@repo/app/agents/components/workspace/token-trend-chart";

export function WebAgentDetail({
  orgSlug,
  slug,
}: {
  orgSlug: string;
  slug: string;
}) {
  return (
    <AgentDetail
      analytics={(component) => (
        <TokenTrendSection component={component} slug={slug} />
      )}
      backHref={`/${orgSlug}/agents`}
      getSessionHref={(row) => `/${orgSlug}/sessions/${row.id}`}
      slug={slug}
    />
  );
}

function TokenTrendSection({
  component,
  slug,
}: {
  component: AgentComponentDetail;
  slug: string;
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="font-semibold text-lg tracking-tight">Token trend</h2>
      <p className="text-muted-foreground text-sm">
        Per-model usage over time, bucketed by session start day. Toggle between
        tokens and spend, grouped by model or provider; vertical markers show
        when each version was created and first used.
      </p>
      <TokenTrendChart
        sessions={component.sessions}
        slug={slug}
        usageSessions={component.usageSessions}
        versions={component.versions}
      />
    </section>
  );
}
