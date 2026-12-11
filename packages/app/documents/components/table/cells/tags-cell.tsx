"use client";

import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { TagEntityType } from "@repo/api/src/types/tag";
import { useDocumentCellClasses } from "@repo/app/documents/components/table/cells/cell-frame";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { EntityTagsCell } from "@repo/app/tags/components/entity-tags-cell";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";

export function TagsCell({ item }: { item: DocumentRowItem }) {
  const buildOrgPath = useOrgPath();
  const cells = useDocumentCellClasses();
  const { navigate } = useNavigation();
  const tags = "tags" in item.data ? (item.data.tags ?? []) : [];

  const entityId = item.kind === "document" ? item.data.id : null;
  const documentTitle = item.kind === "document" ? item.data.title : "";

  return (
    <div className={entityId ? cells.contentBox : cells.box}>
      <EntityTagsCell
        canApply
        canRemove
        editLabel={`Edit tags for ${documentTitle ?? "this document"}`}
        emptyValue={null}
        entityId={entityId}
        entityType={TagEntityType.Artifact}
        onChipClick={(tag) =>
          navigate(buildOrgPath(`/search?tagId=${encodeURIComponent(tag.id)}`))
        }
        surface={ArtifactStatusEditSurface.InlineCell}
        tags={tags}
      />
    </div>
  );
}
