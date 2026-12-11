import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import type { RowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import type { GridSelectionModifiers } from "@repo/design-system/lib/grid-table-v2-selection";

/**
 * A stand-in `DocumentRow` for DocumentsView coverage: it shows the row's
 * selection, offers its checkbox toggle, and wires the REAL row menu the view
 * built (ISS-14491) to a right-click, so menu cases run production wiring.
 */
export function StubDocumentRow({
  item,
  isSelected,
  showCheckbox,
  onSelectionChange,
  contextMenu,
}: {
  item: DocumentRowItem;
  isSelected?: boolean;
  showCheckbox?: boolean;
  onSelectionChange?: (
    id: string,
    checked: boolean,
    modifiers?: GridSelectionModifiers
  ) => void;
  contextMenu?: RowContextMenu<DocumentRowItem>;
}) {
  return (
    <table>
      <tbody>
        <tr
          data-testid={`row-${item.data.id}`}
          {...contextMenu?.rowProps(item)}
        >
          <td>
            <span data-testid={`row-${item.data.id}-selected`}>
              {String(Boolean(isSelected))}
            </span>
            {showCheckbox && (
              <button
                onClick={(event) =>
                  onSelectionChange?.(item.data.id, !isSelected, event)
                }
                type="button"
              >
                {`toggle-${item.data.id}`}
              </button>
            )}
          </td>
        </tr>
      </tbody>
    </table>
  );
}
