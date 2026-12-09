"use client";

import type {
  AgentComponent,
  AgentComponentDetail,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { useCoarseNow } from "@repo/app/shared/hooks/use-coarse-now";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { MonoIdCell } from "@repo/design-system/components/ui/mono-id-cell";
import { Link } from "@repo/navigation/link";
import { Clock3Icon } from "lucide-react";
import type { ReactNode } from "react";
import type { SessionHrefTarget } from "../../lib/agent-component-session-adapter";
import { adaptAgentComponentSessions } from "../../lib/agent-component-session-adapter";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import {
  DetailTabUnit,
  detailTabTruncationReadout,
} from "../../lib/detail-tab-truncation-readout";
import { resolveUsageSignal, UsageSignal } from "../../lib/usage-signal";
import { versionLabelBySession } from "../../lib/version-label";
import { SessionsTable } from "../sessions/session-detail-table";

export function DetailSessionsTab({
  component,
  sessions,
  sessionsTabTruncated = false,
  usageSessions,
  versions,
  getSessionHref,
}: {
  component: AgentComponent;
  sessions: readonly AgentSessionListItem[];
  sessionsTabTruncated?: boolean;
  usageSessions?: AgentComponentDetail["usageSessions"];
  versions?: readonly ComponentVersion[];
  getSessionHref?: (session: SessionHrefTarget) => string;
}) {
  const now = useCoarseNow(SESSION_DURATION_TICK_MS);
  const rows = adaptAgentComponentSessions(component, sessions, {
    now,
  }).slice(0, AGENTS_PAGE_SIZE);
  const truncationNotice = sessionsTruncationNotice(
    component.sessions,
    sessions.length,
    rows.length,
    sessionsTabTruncated
  );
  const labelBySession = versionLabelBySession(
    usageSessions ?? [],
    versions ?? []
  );
  const showVersion = labelBySession.size > 0;

  const renderVersion = (rowId: string): ReactNode => {
    const label = labelBySession.get(rowId);
    return <MonoIdCell label="Version" value={label} />;
  };

  if (rows.length === 0) {
    return (
      <SessionsEmptyState
        signal={resolveUsageSignal(
          component.sessions,
          usageSessions?.length ?? 0
        )}
      />
    );
  }

  return (
    <>
      <SessionsTable
        extraColumnLabel={showVersion ? "Version" : undefined}
        items={rows}
        renderExtraColumn={
          showVersion ? (row) => renderVersion(row.id) : undefined
        }
        renderName={(row, className) =>
          getSessionHref ? (
            <Link
              className={`${className} min-w-0 hover:underline`}
              href={getSessionHref(row)}
            >
              {row.name}
            </Link>
          ) : (
            <span className={className}>{row.name}</span>
          )
        }
        showProvenanceChip
      />
      {truncationNotice ? (
        <p className="mt-2 text-muted-foreground text-sm">{truncationNotice}</p>
      ) : null}
    </>
  );
}

function SessionsEmptyState({ signal }: { signal: UsageSignal }) {
  if (signal === UsageSignal.Present) {
    return (
      <EmptyState
        description="This data source recorded usage but can't list the individual sessions."
        icon={Clock3Icon}
        size="compact"
        title="Session details unavailable"
      />
    );
  }
  if (signal === UsageSignal.Unknown) {
    return (
      <EmptyState
        description="This data source couldn't report the sessions for this component."
        icon={Clock3Icon}
        size="compact"
        title="Sessions unavailable"
      />
    );
  }
  return (
    <EmptyState
      description="No sessions have invoked this component yet."
      icon={Clock3Icon}
      size="compact"
      title="No sessions yet"
    />
  );
}

function sessionsTruncationNotice(
  trueTotal: number | null | undefined,
  delivered: number,
  rendered: number,
  sessionsTabTruncated: boolean
): string | null {
  if (trueTotal != null && trueTotal >= delivered) {
    return detailTabTruncationReadout({
      isTotalPartial: false,
      rendered,
      total: trueTotal,
      unit: DetailTabUnit.Sessions,
    });
  }
  const mayHaveMore = delivered > rendered || sessionsTabTruncated;
  return mayHaveMore
    ? detailTabTruncationReadout({
        isTotalPartial: true,
        rendered,
        total: delivered,
        unit: DetailTabUnit.Sessions,
      })
    : null;
}
