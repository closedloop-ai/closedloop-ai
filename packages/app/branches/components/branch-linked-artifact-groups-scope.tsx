"use client";

import {
  type LinkedArtifactGroupsRender,
  ResolvedLinkedArtifactGroupsScope,
} from "@repo/app/documents/components/resolved-linked-artifact-groups-scope";
import { HTTP_BRANCHES_DATA_SOURCE_SCOPE } from "../data-source/branches-data-source";
import {
  useBranchesDataSourceScope,
  useBranchesQueryContextOptional,
} from "../data-source/provider";
import { branchesKeys } from "../hooks/use-branches";
import {
  type BranchLinkedArtifactHosts,
  branchLinkedArtifactGroups,
} from "./branch-linked-artifact-groups";

export function BranchLinkedArtifactGroupsScope({
  children,
  hosts,
}: Readonly<{
  children: LinkedArtifactGroupsRender;
  hosts: BranchLinkedArtifactHosts;
}>) {
  const readsCloud =
    useBranchesDataSourceScope() === HTTP_BRANCHES_DATA_SOURCE_SCOPE;
  const { queryClient } = useBranchesQueryContextOptional();
  return (
    <ResolvedLinkedArtifactGroupsScope
      artifactId={hosts.detail.artifactId}
      onLinksChanged={() => {
        queryClient?.invalidateQueries({ queryKey: branchesKeys.details() });
      }}
      readsCloud={readsCloud}
      toGroups={(links, pageArtifactId) =>
        branchLinkedArtifactGroups(hosts, links, pageArtifactId)
      }
    >
      {children}
    </ResolvedLinkedArtifactGroupsScope>
  );
}
