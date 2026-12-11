"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { ARTIFACT_NOUN } from "@repo/app/shared/lib/artifact-noun";
import { DropdownMenuItem } from "@repo/design-system/components/ui/dropdown-menu";
import { pluralize } from "@repo/design-system/lib/count-noun";
import { ArtifactListStatusMenu } from "../../artifacts/components/artifact-list-cells";
import type { RowEditHandlers } from "../../documents/components/table/row-edit-context";
import { documentRowFromArtifact } from "../../documents/lib/artifact-row-adapter";
import { resolveProjectArtifactsTruncationNote } from "../lib/project-artifacts-pagination";

export function ProjectArtifactListTruncationNotice({
  typed,
  tree,
}: {
  typed: boolean;
  tree: ProjectTreeDetailsResponse | undefined;
}) {
  return (
    <p className="px-4 py-2 text-muted-foreground text-xs" role="status">
      {resolveProjectArtifactsTruncationNote(
        tree,
        typed ? pluralize(ARTIFACT_NOUN, 2) : "top-level artifacts"
      )}
    </p>
  );
}

export function ProjectArtifactBoardStatusMenu({
  artifact,
  editHandlers,
}: {
  artifact: DetailedArtifact | undefined;
  editHandlers: RowEditHandlers;
}) {
  const document = artifact && documentRowFromArtifact(artifact, null);
  return document ? (
    <ArtifactListStatusMenu
      document={document}
      editHandlers={editHandlers}
      surface={ArtifactStatusEditSurface.Board}
    />
  ) : (
    <DropdownMenuItem disabled>Status is source-managed</DropdownMenuItem>
  );
}
