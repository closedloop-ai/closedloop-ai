import type { ReactNode } from "react";
import { NavId } from "../navigation/route-table";
import { LabsPageHold, LabsPageUnavailable } from "./labs-gate-surfaces";
import { PageShell } from "./layout/page-shell";

const meta = {
  title: "Composites v1.0/Desktop Shell/Labs Gate Surfaces",
  tags: ["deprecated"],
  component: LabsPageUnavailable,
  parameters: {
    layout: "fullscreen",
  },
};

export default meta;

export const UnavailableShortTitle = {
  render: () => frame(<LabsPageUnavailable pageId={NavId.Insights} />),
};

export const UnavailableLongTitle = {
  render: () => frame(<LabsPageUnavailable pageId={NavId.Documents} />),
};

export const UnavailablePerItemGate = {
  render: () => frame(<LabsPageUnavailable pageId={NavId.Agents} />),
};

export const HoldHandoff = {
  render: () =>
    handoff(
      <LabsPageHold pageId={NavId.Insights} />,
      <PageShell title="Insights">
        <div className="flex h-96 w-full items-center justify-center rounded-xl border border-border bg-card text-muted-foreground text-sm">
          Resolved Insights body
        </div>
      </PageShell>
    ),
};

function frame(children: ReactNode) {
  return <div className="flex h-[540px] flex-col">{children}</div>;
}

function handoff(hold: ReactNode, resolved: ReactNode) {
  return (
    <div className="flex flex-col gap-6 p-6">
      <section aria-label="Labs gate hold (flag snapshot in flight)">
        <h2 className="pb-2 font-medium text-muted-foreground text-sm">
          Labs gate hold (flag snapshot in flight)
        </h2>
        {frame(hold)}
      </section>
      <section aria-label="Resolved destination">
        <h2 className="pb-2 font-medium text-muted-foreground text-sm">
          Resolved destination
        </h2>
        {frame(resolved)}
      </section>
    </div>
  );
}
