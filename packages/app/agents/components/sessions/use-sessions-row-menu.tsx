"use client";

import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { ListBulkContextSelection } from "@repo/app/shared/components/generic-artifact-surface/use-list-bulk-selection";
import {
  rowContextMenuContent,
  rowLinkMenuItems,
} from "@repo/app/shared/components/row-context-menu-items";
import {
  registeredSelectionMenu,
  selectionRowContextMenu,
} from "@repo/app/shared/components/selection-row-context-menu";
import { useWebUrl } from "@repo/app/shared/components/web-url-provider";
import type { RowContextMenuRenderer } from "@repo/design-system/components/ui/row-context-menu";
import { useNavigation } from "@repo/navigation/use-navigation";

/**
 * ISS-14491 Q-006 (Daveth Oakhurst, 2026-11-24, "Include Sessions"): the Sessions
 * row menu through the shared owner every list uses. One row offers its links
 * (Open detail, Open in new tab, Copy link); a selection offers Copy links.
 * Sessions have no delete and no row command, so the menu offers no other
 * action. Each host resolves the in-app href to its web address through its
 * WebUrlProvider, as the Branches menu does, so Desktop needs no new path;
 * Desktop's provider also hides Open in new tab (ISS-14491 D).
 */
export function useSessionsRowMenu({
  contextSelection,
  getSessionHref,
}: {
  contextSelection?: ListBulkContextSelection<SessionTableRow>;
  getSessionHref?: (row: SessionTableRow) => string | null;
}): RowContextMenuRenderer<SessionTableRow> | undefined {
  const webUrl = useWebUrl();
  if (!getSessionHref) {
    return undefined;
  }
  const hrefOf = (row: SessionTableRow) => getSessionHref(row) ?? undefined;
  // Every link item needs the row's href, so a row without one keeps the
  // browser's own menu.
  const renderSingle: RowContextMenuRenderer<SessionTableRow> = (item) => {
    const href = hrefOf(item);
    return href
      ? rowContextMenuContent([
          {
            key: "links",
            items: [<SessionRowLinkMenuItems href={href} key="links" />],
          },
        ])
      : null;
  };
  return (item, request) =>
    contextSelection
      ? selectionRowContextMenu({
          clear: contextSelection.selection.clear,
          item,
          renderBulk: (rows) =>
            registeredSelectionMenu({
              actionIds: [],
              context: { ...contextSelection, rows },
              urls: rows.map((row) => webUrl(hrefOf(row))),
            }),
          renderSingle,
          request,
          selectedRows: contextSelection.rows,
        })
      : renderSingle(item, request);
}

/**
 * One Sessions row's link items, which read navigation only once the menu
 * opens, so the list itself mounts without a navigation context. Open detail
 * always renders here, so the group is never empty.
 */
function SessionRowLinkMenuItems({ href }: Readonly<{ href: string }>) {
  const navigation = useNavigation();
  return (
    <>
      {rowLinkMenuItems({
        href,
        onOpenDetail: () => navigation.navigate(href),
      })}
    </>
  );
}
