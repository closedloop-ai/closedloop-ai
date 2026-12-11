import {
  type ArtifactListColumnExtension,
  columnWidthBounds,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ColumnFieldKind } from "@repo/design-system/lib/column-registry";

export function extensionColumnFixture(
  id: string
): ArtifactListColumnExtension {
  return {
    id,
    label: id,
    kind: ColumnFieldKind.Choice,
    width: columnWidthBounds(140),
    filterable: true,
    renderCell: () => null,
  };
}
