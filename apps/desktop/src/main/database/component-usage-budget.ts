/**
 * @file component-usage-budget.ts
 * @description T-8.6 / FEA-3029 / ISS-6884 — the desktop PRODUCER budgeting for
 * a session's `components[]` (per-session `agent_component_session_usage` rows)
 * before they are emitted on the sync wire.
 *
 * Extracted from the grandfathered `sync-source.ts` (shrink-only) as a pure,
 * unit-testable helper. The mapping to the wire shape and the whole-group
 * sendability rule are one cohesive responsibility with a single caller, so
 * they own a module rather than another 100 lines of the reader.
 */

import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedComponentUsage } from "@repo/api/src/types/agent-session";
import { MAX_SYNCED_COMPONENT_USAGE } from "@repo/api/src/types/agent-session";
import { MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS } from "@repo/lib/harness/launch-attribution";
import type { SqliteComponentUsageRow } from "./db-row-types.js";

export const MAX_SESSION_COMPONENT_USAGE = MAX_SYNCED_COMPONENT_USAGE;

export function dropUnsendableComponentGroups(
  usageRows: SqliteComponentUsageRow[],
  onDropped?: (group: SqliteComponentUsageRow, branchRows: number) => void
): SqliteComponentUsageRow[] {
  const sendable: SqliteComponentUsageRow[] = [];
  let index = 0;
  while (index < usageRows.length) {
    const groupStart = index;
    const head = usageRows[groupStart];
    while (
      index < usageRows.length &&
      usageRows[index].component_kind === head.component_kind &&
      usageRows[index].component_key === head.component_key
    ) {
      index++;
    }
    if (index - groupStart > MAX_SESSION_COMPONENT_USAGE) {
      onDropped?.(head, index - groupStart);
      continue;
    }
    for (let cursor = groupStart; cursor < index; cursor++) {
      sendable.push(usageRows[cursor]);
    }
  }
  return sendable;
}

export function buildBoundedComponentUsage(
  usageRows: SqliteComponentUsageRow[],
  onDropped?: (group: SqliteComponentUsageRow, branchRows: number) => void,
  firstAttributedSkill?: string | null
): { components: SyncedComponentUsage[] } | Record<string, never> {
  if (usageRows.length === 0) {
    return {};
  }
  const sendable = dropUnsendableComponentGroups(usageRows, onDropped);

  if (sendable.length === 0) {
    return {};
  }
  const components: SyncedComponentUsage[] = sendable.map((row) => ({
    componentKind: row.component_kind,
    componentKey: row.component_key,
    externalComponentId: row.agent_component_id ?? null,
    harness: row.harness ?? null,
    invocations: row.invocations,
    errorCount: row.error_count,
    firstInvokedAt: row.first_invoked_at ?? null,
    lastInvokedAt: row.last_invoked_at ?? null,

    gitBranch: row.git_branch === "" ? null : row.git_branch,

    componentVersionHash: row.component_version_hash ?? null,

    ...(firstAttributedSkill != null &&
    row.component_kind === LAUNCH_ATTRIBUTED_COMPONENT_KIND &&
    row.component_key === firstAttributedSkill
      ? { isFirstAttributedSkill: true }
      : {}),
  }));
  return { components };
}

const LAUNCH_ATTRIBUTED_COMPONENT_KIND = AgentComponentKind.Skill;

export function readLaunchAttributedSkill(
  metadata: Record<string, unknown> | null | undefined
): string | null {
  const facet = metadata?.harnessLaunchAttribution;
  if (typeof facet !== "object" || facet === null) {
    return null;
  }
  const skill = (facet as Record<string, unknown>).firstAttributedSkill;
  return typeof skill === "string" &&
    skill.length > 0 &&
    skill.length <= MAX_LAUNCH_ATTRIBUTION_VALUE_CHARS
    ? skill
    : null;
}

export function buildSessionComponentUsageField(
  usageRows: SqliteComponentUsageRow[],
  metadata: Record<string, unknown> | null | undefined,
  onOversizedGroup: (message: string) => void
): { components: SyncedComponentUsage[] } | Record<string, never> {
  return buildBoundedComponentUsage(
    usageRows,
    (group, branchRows) =>
      onOversizedGroup(
        `component usage group (${group.component_kind}, ${group.component_key}) has ${branchRows} branch rows, past the ${MAX_SESSION_COMPONENT_USAGE}-row per-payload cap; DROPPING the group (a partial group would make the cloud prune delete its other branches) — its rows do not sync`
      ),
    readLaunchAttributedSkill(metadata)
  );
}
