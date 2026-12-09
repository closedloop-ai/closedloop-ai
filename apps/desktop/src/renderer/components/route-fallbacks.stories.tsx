import { SessionDetailLoading } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { AgentDetailLoading } from "@repo/app/agents/components/workspace/agent-detail-states";
import type { ReactNode } from "react";
import {
  AgentDetailRouteFallback,
  DETAIL_FALLBACK_LABELS,
  DetailFallbackKind,
  DetailRouteFallback,
  PageFallback,
} from "./route-fallbacks";

const meta = {
  title: "Composites v1.0/Desktop Shell/Route Fallbacks",
  tags: ["deprecated"],
  component: DetailRouteFallback,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const SessionHandoff = {
  render: () =>
    handoff(
      <DetailRouteFallback kind={DetailFallbackKind.Session} />,
      <SessionDetailLoading />
    ),
};

export const BranchFallback = {
  render: () => frame(<DetailRouteFallback kind={DetailFallbackKind.Branch} />),
};

export const AgentHandoff = {
  render: () =>
    handoff(
      <AgentDetailRouteFallback label={DETAIL_FALLBACK_LABELS.agent} />,
      <AgentDetailLoading />
    ),
};

export const GenericPageFallback = {
  render: () => frame(<PageFallback />),
};

function frame(children: ReactNode) {
  return <div className="flex h-[540px] flex-col">{children}</div>;
}

function handoff(fallback: ReactNode, real: ReactNode) {
  return (
    <div className="flex flex-col gap-6 p-6">
      <section aria-label="Suspense fallback">
        <h2 className="pb-2 font-medium text-muted-foreground text-sm">
          Suspense fallback (chunk loading)
        </h2>
        {frame(fallback)}
      </section>
      <section aria-label="Resolved in-page loading state">
        <h2 className="pb-2 font-medium text-muted-foreground text-sm">
          Resolved view's own loading state
        </h2>
        {frame(real)}
      </section>
    </div>
  );
}
