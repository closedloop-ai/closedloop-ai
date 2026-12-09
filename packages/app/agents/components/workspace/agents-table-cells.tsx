"use client";

import type { AgentComponent } from "@repo/api/src/types/agent-component";
import { resolveAlwaysShowActions } from "@repo/app/shared/lib/adaptive-props";
import { CountCell } from "@repo/design-system/components/ui/count-cell";
import {
  GridEmptyValue,
  ROW_ACTIONS_COLUMN_ID,
} from "@repo/design-system/components/ui/grid-table";
import { TooltipTrigger } from "@repo/design-system/components/ui/tooltip";
import type { CountNoun } from "@repo/design-system/lib/count-noun";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import type { ReactNode } from "react";
import {
  CollaboratorStack,
  hasVersionHistoryAffordance,
  isNewlyDiscovered,
  KindLabel,
  NewDot,
  NUMBER_FORMAT,
  SourceLabel,
  StatusDot,
} from "../../lib/component-meta";
import { SESSIONS_NOUN } from "../../lib/sessions-noun";
import {
  TRUNCATED_LABEL_CLASS,
  TruncatedLabelTooltip,
} from "../../lib/truncated-label-tooltip";
import { HarnessBadge } from "../session-status-badges";
import { AgentRowActionsMenu } from "./agent-row-actions-menu";
import { MetricCell } from "./loc-per-dollar-cell";

const HOVER_REVEAL_CLASS =
  "opacity-0 touch:opacity-100 transition-opacity group-hover:opacity-100 has-[[data-state=open]]:opacity-100";

const ActionsCell = ({
  component,
  getComponentHref,
  alignEnd = true,
  alwaysShowActions,
}: {
  component: AgentComponent;
  getComponentHref?: (item: AgentComponent) => string;
  alignEnd?: boolean;
  alwaysShowActions?: boolean;
}): ReactNode => (
  <div
    className={cn(
      "flex items-center",
      resolveAlwaysShowActions(alwaysShowActions) ? null : HOVER_REVEAL_CLASS,
      alignEnd && "w-full justify-end"
    )}
  >
    <AgentRowActionsMenu getComponentHref={getComponentHref} item={component} />
  </div>
);

const ACTIVE_RECENCY_WINDOW_MS = 60 * 60 * 1000;

function isRecentlyActive(lastInvokedAt: string | undefined): boolean {
  if (!lastInvokedAt) {
    return false;
  }
  const invoked = Date.parse(lastInvokedAt);
  if (Number.isNaN(invoked)) {
    return false;
  }
  return Date.now() - invoked <= ACTIVE_RECENCY_WINDOW_MS;
}

const ActiveDot = (): ReactNode => (
  <StatusDot
    label="Active in the last hour"
    testId="agent-active-dot"
    tone="active"
  />
);

export function renderNameLead(
  component: AgentComponent,
  getComponentHref?: (item: AgentComponent) => string
): ReactNode {
  const nameClassName = `block ${TRUNCATED_LABEL_CLASS} font-medium text-sm`;

  const nameTrigger = getComponentHref ? (
    <TooltipTrigger asChild>
      <Link
        className={`${nameClassName} hover:underline`}
        href={getComponentHref(component)}
      >
        {component.name}
      </Link>
    </TooltipTrigger>
  ) : (
    <TooltipTrigger className={`${nameClassName} text-left`} type="button">
      {component.name}
    </TooltipTrigger>
  );

  const name = (
    <TruncatedLabelTooltip fullValue={component.name} trigger={nameTrigger} />
  );

  const isNew = isNewlyDiscovered(component.firstSeenAt);
  const isActive = isRecentlyActive(component.lastInvokedAt);

  if (!(isNew || isActive)) {
    return name;
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {name}
      {isNew ? <NewDot /> : null}
      {isActive ? <ActiveDot /> : null}
    </span>
  );
}

const VersionsCell = ({
  component,
  alignEnd,
}: {
  component: AgentComponent;

  alignEnd?: boolean;
}): ReactNode => {
  if (!hasVersionCountSignal(component)) {
    return <GridEmptyValue alignEnd={alignEnd} />;
  }
  return (
    <span
      className={cn(
        "text-muted-foreground text-sm tabular-nums",
        alignEnd && "ml-auto"
      )}
      data-testid="agent-version-count"
    >
      {NUMBER_FORMAT.format(component.versionCount)}
    </span>
  );
};

export function hasVersionCountSignal(
  component: AgentComponent
): component is AgentComponent & { versionCount: number } {
  const { versionCount, kind } = component;
  return (
    versionCount !== undefined &&
    versionCount > 1 &&
    hasVersionHistoryAffordance(kind)
  );
}

type RenderCellOptions = {
  getComponentHref?: (item: AgentComponent) => string;
  alwaysShowActions?: boolean;

  alignEnd?: boolean;

  alignCountsEnd?: boolean;
};

export function renderCell(
  columnId: string,
  component: AgentComponent,
  {
    getComponentHref,
    alwaysShowActions,
    alignEnd,
    alignCountsEnd,
  }: RenderCellOptions
): ReactNode {
  switch (columnId) {
    case "type":
      return <KindLabel kind={component.kind} />;
    case "metric":
      return <MetricCell alignEnd={alignEnd} component={component} />;

    case "collaborators":
      return <CollaboratorStack users={component.collaborators} />;
    case "source":
      return <SourceLabel component={component} />;
    case "harness":
      return <HarnessBadge harness={component.harness} />;
    case "invocations":
      return (
        <CountCell
          alignEnd={alignCountsEnd}
          count={component.invocations}
          noun={INVOCATIONS_NOUN}
        />
      );
    case "sessions":
      return (
        <CountCell
          alignEnd={alignCountsEnd}
          count={component.sessions}
          noun={SESSIONS_NOUN}
        />
      );

    case "versions":
      return <VersionsCell alignEnd={alignCountsEnd} component={component} />;
    case ROW_ACTIONS_COLUMN_ID:
      return (
        <ActionsCell
          alignEnd={alignEnd}
          alwaysShowActions={alwaysShowActions}
          component={component}
          getComponentHref={getComponentHref}
        />
      );
    default:
      return null;
  }
}

const INVOCATIONS_NOUN: CountNoun = {
  one: "invocation",
  other: "invocations",
};
