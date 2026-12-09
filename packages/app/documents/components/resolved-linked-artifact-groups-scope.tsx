"use client";

import {
  type ArtifactLinkWithEndpoints,
  LinkDirection,
  LinkQueryMode,
} from "@repo/api/src/types/artifact";
import { useApiClientOptional } from "@repo/app/shared/api/use-api-client-optional";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import { LinkedArtifactsEditingContext } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifacts-editing";
import type { ReactNode } from "react";
import { useResolvedArtifactLinks } from "../hooks/use-artifact-links";
import { useLinkedArtifactsEditingController } from "./linked-artifacts/use-linked-artifacts-editing-controller";

export type LinkedArtifactGroupsRender = (
  groups: readonly LinkedArtifactTableGroup[],
  failed: boolean
) => ReactNode;

type ResolvedLinkedArtifactGroupsScopeProps = Readonly<{
  artifactId: string | null | undefined;
  children: LinkedArtifactGroupsRender;
  enabled?: boolean;
  /** The rows drawn when the links are not read; absent draws none. */
  fallbackGroups?: () => LinkedArtifactTableGroup[];
  /** Called after an add or remove succeeds, for host fields derived from links. */
  onLinksChanged?: () => void;
  read?: ResolvedLinksRead;
  readsCloud: boolean;
  toGroups: (
    links: readonly ArtifactLinkWithEndpoints[],
    pageArtifactId: string
  ) => LinkedArtifactTableGroup[];
}>;

/**
 * A Details host's linked-artifacts table, fed from its artifact's resolved
 * links in both directions (PLN-2175). The documents slice owns the links read,
 * so the Session and Branch hosts share this one reader and keep only their
 * source check and row mapping.
 *
 * The read mounts only under the host's cloud source with an API port. Off
 * that read (desktop Local mode, or no API port) the table draws the host's
 * `fallbackGroups`, and none for a host that passes none: the Branch host
 * passes none (Kerensa Whitlock 2026-10-09, PLN-2175 campaign), the Session host its
 * payload's rows (ISS-13145). Nothing is drawn while the read is pending, so a
 * row the links later absorb never flashes in and out.
 *
 * It also owns inline add and remove (ISS-12860): once the read has settled,
 * the table gets the editing slot, so every host that mounts this reader edits
 * its links the same way. Pending, failed and Local renders get none.
 */
export function ResolvedLinkedArtifactGroupsScope({
  artifactId,
  children,
  enabled = true,
  fallbackGroups,
  onLinksChanged,
  read,
  readsCloud,
  toGroups,
}: ResolvedLinkedArtifactGroupsScopeProps) {
  const apiClient = useApiClientOptional();
  if (!(readsCloud && apiClient && artifactId)) {
    return children(fallbackGroups?.() ?? [], false);
  }
  return (
    <ResolvedLinkedArtifactGroupsReader
      artifactId={artifactId}
      enabled={enabled}
      onLinksChanged={onLinksChanged}
      read={read}
      toGroups={toGroups}
    >
      {children}
    </ResolvedLinkedArtifactGroupsReader>
  );
}

function ResolvedLinkedArtifactGroupsReader({
  artifactId,
  children,
  enabled,
  onLinksChanged,
  read = DIRECT_LINKS_READ,
  toGroups,
}: Omit<
  ResolvedLinkedArtifactGroupsScopeProps,
  "artifactId" | "fallbackGroups" | "readsCloud"
> & {
  artifactId: string;
}) {
  const links = useResolvedArtifactLinks(artifactId, {
    ...read,
    ...(enabled === false ? { enabled: false } : {}),
  });
  if (links.isError) {
    return children([], true);
  }
  if (links.isPending) {
    return children([], false);
  }
  return (
    <ResolvedLinkedArtifactGroupsEditing
      artifactId={artifactId}
      links={links.data ?? []}
      onLinksChanged={onLinksChanged}
    >
      {children(toGroups(links.data ?? [], artifactId), false)}
    </ResolvedLinkedArtifactGroupsEditing>
  );
}

function ResolvedLinkedArtifactGroupsEditing({
  artifactId,
  children,
  links,
  onLinksChanged,
}: Readonly<{
  artifactId: string;
  children: ReactNode;
  links: readonly ArtifactLinkWithEndpoints[];
  onLinksChanged?: () => void;
}>) {
  const editing = useLinkedArtifactsEditingController({
    links,
    onLinksChanged,
    pageArtifactId: artifactId,
  });
  return (
    <LinkedArtifactsEditingContext.Provider value={editing}>
      {children}
    </LinkedArtifactsEditingContext.Provider>
  );
}

type ResolvedLinksOptions = NonNullable<
  Parameters<typeof useResolvedArtifactLinks>[1]
>;

export type ResolvedLinksRead = Readonly<
  Required<Pick<ResolvedLinksOptions, "direction" | "mode">> &
    Pick<ResolvedLinksOptions, "branchMeasurements">
>;

const DIRECT_LINKS_READ: ResolvedLinksRead = {
  direction: LinkDirection.Both,
  mode: LinkQueryMode.Direct,
};
