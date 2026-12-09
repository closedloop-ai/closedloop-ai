"use client";

import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { Button } from "@repo/design-system/components/ui/button";
import { FilterChip } from "@repo/design-system/components/ui/filter-chip";
import { useSessionOwnerNameResolver } from "../../hooks/use-session-owner-name-resolver";
import { useSessionProjectNameResolver } from "../../hooks/use-session-project-name-resolver";
import {
  buildSessionOwnerScopeChip,
  deriveSessionFilterChips,
  mergeSessionScopeChips,
} from "../../lib/session-active-filter-chips";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
  useSessionFilterFacetGroups,
  withoutOwnerFacetValue,
} from "../../lib/session-filter-adapter";

type SessionsActiveFiltersBarProps = {
  filters: SessionFacetFilters;
  onFiltersChange: (next: SessionFacetFilters) => void;

  usage?: AgentSessionUsageSummary;

  onClearAll?: () => void;

  scopeUserId?: string | null;

  onRemoveScopeUser?: (nextFilters: SessionFacetFilters) => void;

  includeProjectFilter?: boolean;
};

/**
 * ISS-10301: NO PRODUCTION CALLER. The v1 `SessionsToolbar` was the last one, and
 * the live v2 toolbar renders the chip row inside the shared `ListSurfaceToolbar`
 * (`sessions-list-toolbar-v2.tsx`), so the chip row itself is not a lost
 * capability. Left standing rather than deleted with the v1 stack because
 * `__tests__/sessions-owner-name-resolution.test.tsx` pins the ISS-4974 contract
 * — never fabricate an owner name, never fetch the roster reflexively — through
 * this component, and that contract is LIVE: `useSessionOwnerNameResolver` is
 * read by `apps/app/components/agent-sessions/sessions-list-v2-host.tsx`.
 * Removing this file means re-pointing that suite at the resolver on the v2 path,
 * which is its own reviewable change; deleting both together would drop real
 * coverage of a live contract.
 */

export function SessionsActiveFiltersBar({
  filters,
  onFiltersChange,
  usage,
  onClearAll,
  scopeUserId,
  onRemoveScopeUser,
  includeProjectFilter,
}: SessionsActiveFiltersBarProps) {
  const resolveOwnerName = useSessionOwnerNameResolver({
    scopeUserId,
    selectedUserIds: filters.userIds,
    usage,
  });

  const resolveProjectName = useSessionProjectNameResolver({
    enabled: includeProjectFilter === true,
    selectedProjectIds: filters.projectIds,
    usage,
  });
  const groups = useSessionFilterFacetGroups(filters, onFiltersChange, usage, {
    includeChangePrFilters: true,
    includeProjectFilter,
    resolveOwnerName,
    resolveProjectName,
  });
  const facetChips = deriveSessionFilterChips(groups);

  const chips =
    scopeUserId && onRemoveScopeUser
      ? mergeSessionScopeChips(
          [
            buildSessionOwnerScopeChip(
              groups,
              scopeUserId,
              () =>
                onRemoveScopeUser(withoutOwnerFacetValue(filters, scopeUserId)),
              resolveOwnerName
            ),
          ],
          facetChips
        )
      : facetChips;

  if (chips.length === 0) {
    return null;
  }

  const handleClearAll =
    onClearAll ?? (() => onFiltersChange(DEFAULT_SESSION_FACET_FILTERS));

  return (
    <div className="flex max-h-16 flex-wrap items-center gap-1 overflow-y-auto">
      {chips.map((chip) => (
        <FilterChip
          key={chip.key}
          label={`${chip.facetLabel}: ${chip.valueLabel}`}
          onRemove={chip.remove}
        />
      ))}
      <Button
        className="h-auto px-2 py-1 text-xs"
        onClick={handleClearAll}
        variant="ghost"
      >
        Clear all
      </Button>
    </div>
  );
}
