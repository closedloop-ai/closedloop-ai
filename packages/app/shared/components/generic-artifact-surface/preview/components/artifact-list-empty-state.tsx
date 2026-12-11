"use client";

import { PRIMARY_NAV_DESTINATIONS } from "@repo/app/shared/lib/primary-nav-destinations";
import { ShellNavigationRouteId } from "@repo/app/shared/lib/shell-navigation-contract";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import {
  FileTextIcon,
  FilterXIcon,
  Layers2Icon,
  type LucideIcon,
  TriangleAlertIcon,
} from "lucide-react";
import {
  type ArtifactListEmptyNoun,
  ArtifactListEmptyStateKind,
  noResultsDescription,
  noResultsTitle,
  staleNoResultsDescription,
} from "./artifact-list-empty-copy";
import type { ArtifactListHostRendering } from "./artifact-list-shell-content";

type ArtifactListEmptyStateProps = {
  state: ArtifactListEmptyStateKind;
  onRetry: () => void;
  noun?: ArtifactListEmptyNoun;
  /**
   * The first-use icon for a list whose sidebar icon is not its noun's, such as
   * My Artifacts (CopyCheckIcon), which shares the "artifacts" noun with
   * Project Details (ISS-14495). Failure and filtered states keep their icons.
   */
  icon?: LucideIcon;
};

export function ArtifactListEmptyState({
  state,
  onRetry,
  noun = "documents",
  icon,
}: Readonly<ArtifactListEmptyStateProps>) {
  if (state === ArtifactListEmptyStateKind.BlockingError) {
    return (
      <div className="p-4">
        <EmptyState
          action={
            <Button onClick={onRetry} variant="outline">
              Try again
            </Button>
          }
          description={`We couldn't load your ${noun}. Check your connection and try again.`}
          icon={TriangleAlertIcon}
          title={`Couldn't load ${noun}`}
        />
      </div>
    );
  }

  if (state === ArtifactListEmptyStateKind.StaleNoResults) {
    return (
      <div className="p-4">
        <EmptyState
          action={
            <Button onClick={onRetry} variant="outline">
              Try again
            </Button>
          }
          description={staleNoResultsDescription(noun)}
          icon={FilterXIcon}
          title={noResultsTitle(noun)}
        />
      </div>
    );
  }

  if (state === ArtifactListEmptyStateKind.NoResults) {
    return (
      <div className="p-4">
        <EmptyState
          description={noResultsDescription(noun)}
          icon={FilterXIcon}
          title={noResultsTitle(noun)}
        />
      </div>
    );
  }

  return (
    <div className="p-4">
      <EmptyState
        description={
          noun === "documents"
            ? "Create one with New Document above. Documents your agent sessions produce show up here too."
            : undefined
        }
        icon={icon ?? FIRST_USE_ICON[noun]}
        title={`No ${noun} yet`}
      />
    </div>
  );
}

export type ArtifactListEmptyStatePort = Pick<
  ArtifactListEmptyStateProps,
  "icon" | "noun" | "onRetry" | "state"
>;

export function withArtifactListEmptyState(
  host: ArtifactListHostRendering
): ArtifactListHostRendering {
  if (!host.emptyState) {
    return host;
  }
  return {
    ...host,
    pagedFooter: null,
    pagination: null,
    resultsState: (
      <ArtifactListEmptyState
        icon={host.emptyState.icon}
        noun={host.emptyState.noun}
        onRetry={host.emptyState.onRetry}
        state={host.emptyState.state}
      />
    ),
  };
}

/** The icon the primary nav registry gives a shell route's sidebar entry. */
export function primaryNavIcon(routeId: ShellNavigationRouteId): LucideIcon {
  return (
    PRIMARY_NAV_DESTINATIONS.find(
      (destination) => destination.shellRouteId === routeId
    )?.icon ?? FileTextIcon
  );
}

/**
 * The first-use icon is the one the sidebar shows for that list (ISS-14495), so
 * the empty state and the nav cannot disagree. Documents and Issues read the
 * primary nav registry, whose icons Desktop's `nav-config.ts` matches. Project
 * Details uses the project row icon of the shared `SidebarTeams`
 * (`teams/components/sidebar-teams.tsx`), which web and Desktop both mount.
 */
const FIRST_USE_ICON: Record<ArtifactListEmptyNoun, LucideIcon> = {
  documents: primaryNavIcon(ShellNavigationRouteId.Documents),
  issues: primaryNavIcon(ShellNavigationRouteId.Issues),
  artifacts: Layers2Icon,
};
