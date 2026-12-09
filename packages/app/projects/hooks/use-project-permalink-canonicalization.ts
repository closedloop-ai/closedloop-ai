"use client";

import { useNavigation } from "@repo/navigation/use-navigation";
import { useEffect, useRef } from "react";

export type ProjectPermalinkLocation = {
  orgSlug: string | null;
  projectHref?: (teamId: string, projectId: string) => string;
  requestedTeamId: string;
  projectId: string;
  projectTeamIds: readonly string[] | null;
  search: string;
};

export function resolveProjectPermalinkRedirect(
  location: ProjectPermalinkLocation
): string | null {
  const { orgSlug, requestedTeamId, projectId, projectTeamIds } = location;

  if (!((orgSlug || location.projectHref) && requestedTeamId && projectId)) {
    return null;
  }

  if (!projectTeamIds?.length) {
    return null;
  }

  if (projectTeamIds.includes(requestedTeamId)) {
    return null;
  }

  const canonicalTeamId = projectTeamIds[0];
  const path =
    location.projectHref?.(canonicalTeamId, projectId) ??
    `/${orgSlug}/teams/${canonicalTeamId}/projects/${projectId}`;
  return location.search ? `${path}?${location.search}` : path;
}

export function appendLocationHash(href: string, hash: string): string {
  if (!hash || href.includes("#")) {
    return href;
  }
  return hash.startsWith("#") ? `${href}${hash}` : `${href}#${hash}`;
}

export function projectTeamIdsOf(
  project: { teams?: readonly { id: string }[] } | null | undefined
): readonly string[] | null {
  if (!project?.teams) {
    return null;
  }
  return project.teams.map((entry) => entry.id);
}

export function useProjectPermalinkCanonicalization(
  location: ProjectPermalinkLocation
): string | null {
  const href = resolveProjectPermalinkRedirect(location);
  useProjectPermalinkRedirect(href);
  return href;
}

function useProjectPermalinkRedirect(href: string | null): void {
  const navigation = useNavigation();
  const navigatedToRef = useRef<string | null>(null);

  useEffect(() => {
    if (!href) {
      navigatedToRef.current = null;
      return;
    }
    if (navigatedToRef.current === href) {
      return;
    }
    navigatedToRef.current = href;
    navigation.replace(appendLocationHash(href, currentLocationHash()));
  }, [href, navigation]);
}

function currentLocationHash(): string {
  if (globalThis.window === undefined) {
    return "";
  }
  const hash = globalThis.location.hash;
  return hash.startsWith("#/") ? "" : hash;
}
