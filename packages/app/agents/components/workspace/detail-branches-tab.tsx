"use client";

import type {
  AgentComponentDetail,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { BranchRow as WireBranchRow } from "@repo/api/src/types/branch";
import type { BranchLeadRenderInput } from "@repo/app/branches/components/branches-table";
import { BranchesTable } from "@repo/app/branches/components/branches-table";
import type { BranchRow as RenderBranchRow } from "@repo/app/branches/lib/branch-row";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { GitBranchIcon } from "lucide-react";
import type { ReactNode } from "react";
import { adaptAgentComponentBranches } from "../../lib/agent-component-branch-adapter";
import { AGENTS_PAGE_SIZE } from "../../lib/agents-timeframe";
import {
  DetailTabUnit,
  detailTabTruncationReadout,
} from "../../lib/detail-tab-truncation-readout";
import { resolveUsageSignal, UsageSignal } from "../../lib/usage-signal";
import { versionLabelByBranch } from "../../lib/version-label";

export type { BranchLeadRenderInput } from "@repo/app/branches/components/branches-table";

function lastActivityKey(row: RenderBranchRow): string {
  const value = row.lastActivityAt;
  return typeof value === "string" ? value : "";
}

export function DetailBranchesTab({
  branches,
  branchesTabTruncated = false,
  usageSessions,
  versions,
  getBranchHref,
  renderBranchLink,
}: {
  branches: readonly WireBranchRow[];
  branchesTabTruncated?: boolean;
  usageSessions?: AgentComponentDetail["usageSessions"];
  versions?: readonly ComponentVersion[];
  getBranchHref?: (item: RenderBranchRow) => string;
  renderBranchLink?: (input: BranchLeadRenderInput) => ReactNode;
}) {
  const rows: RenderBranchRow[] = adaptAgentComponentBranches(branches)
    .slice()
    .sort((a, b) => lastActivityKey(b).localeCompare(lastActivityKey(a)))
    .slice(0, AGENTS_PAGE_SIZE);
  const truncationNotice =
    rows.length < branches.length || branchesTabTruncated
      ? detailTabTruncationReadout({
          isTotalPartial: true,
          rendered: rows.length,
          total: branches.length,
          unit: DetailTabUnit.Branches,
        })
      : null;
  const labelByBranch = versionLabelByBranch(
    usageSessions ?? [],
    versions ?? []
  );
  const showVersion = labelByBranch.size > 0;

  if (rows.length === 0) {
    return (
      <BranchesEmptyState
        signal={resolveUsageSignal(
          measurableBranchCount(usageSessions, branchesTabTruncated),
          branchAttributedUsageCount(usageSessions)
        )}
      />
    );
  }

  return (
    <>
      <BranchesTable
        extraColumnLabel={showVersion ? "Version" : undefined}
        getBranchHref={getBranchHref}
        items={rows}
        renderBranchLink={renderBranchLink}
        renderExtraColumn={
          showVersion
            ? (item) =>
                labelByBranch.has(item.branchName) ? (
                  <span className="text-sm">
                    {labelByBranch.get(item.branchName)}
                  </span>
                ) : (
                  <span className="text-muted-foreground text-sm">—</span>
                )
            : undefined
        }
      />
      {truncationNotice ? (
        <p className="mt-2 text-muted-foreground text-sm">{truncationNotice}</p>
      ) : null}
    </>
  );
}

function branchAttributedUsageCount(
  usageSessions: AgentComponentDetail["usageSessions"] | undefined
): number {
  return (usageSessions ?? []).filter((usage) => Boolean(usage.branchName))
    .length;
}

function measurableBranchCount(
  usageSessions: AgentComponentDetail["usageSessions"] | undefined,
  branchesTabTruncated: boolean
): number | undefined {
  if (usageSessions === undefined) {
    return undefined;
  }
  if (branchesTabTruncated) {
    return undefined;
  }
  if (usageSessions.length === 0) {
    return 0;
  }
  const projectsBranchAttribution = usageSessions.every(
    (usage) => usage.branchName !== undefined
  );
  return projectsBranchAttribution
    ? branchAttributedUsageCount(usageSessions)
    : undefined;
}

function BranchesEmptyState({ signal }: { signal: UsageSignal }) {
  if (signal === UsageSignal.Present) {
    return (
      <EmptyState
        description="This data source can't list the branches that reference this component."
        icon={GitBranchIcon}
        size="compact"
        title="Branch details unavailable"
      />
    );
  }
  if (signal === UsageSignal.Unknown) {
    return (
      <EmptyState
        description="This data source couldn't report the branches for this component."
        icon={GitBranchIcon}
        size="compact"
        title="Branches unavailable"
      />
    );
  }
  return (
    <EmptyState
      description="No branches reference this component yet."
      icon={GitBranchIcon}
      size="compact"
      title="No branches yet"
    />
  );
}
