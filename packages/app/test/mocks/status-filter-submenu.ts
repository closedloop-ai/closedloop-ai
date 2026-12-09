import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { genericArtifactStatusKeyLabel } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

/**
 * Open the Status submenu of the filter menu `filterButtonName` names, once
 * the server's Status facet has filled it (its Triage row comes only from the
 * Issues facet).
 */
export async function openIssueStatusSubmenu(
  filterButtonName: string
): Promise<HTMLElement> {
  // ISS-14519: field filters sit under the Filter panel's Add filter menu.
  fireEvent.click(screen.getByRole("button", { name: filterButtonName }));
  fireEvent.pointerDown(
    screen.getByRole("button", { name: TABLE_FILTER_DEFAULT_LABELS.addFilter }),
    { button: 0, ctrlKey: false, pointerType: "mouse" }
  );
  fireEvent.keyDown(
    await screen.findByRole("menuitem", {
      name: new RegExp(`^${TABLE_FILTER_DEFAULT_LABELS.status}`),
    }),
    { key: "ArrowRight" }
  );
  return await waitFor(() => {
    const submenu = screen
      .getAllByRole("menu")
      .find(
        (menu) =>
          within(menu).queryByText(
            genericArtifactStatusKeyLabel(ARTIFACT_STATUS_DETAIL.IssueTriage)
          ) !== null
      );
    if (!submenu) {
      throw new Error("Expected the Status submenu with the server's facet");
    }
    return submenu;
  });
}

/**
 * The submenu's option rows in DOM order, the row each status key's word
 * names, and the rows ArrowDown focuses from the first one onwards. The
 * menu's roving focus moves on a timer, so each step waits for focus to leave
 * the row it was on.
 */
export function statusSubmenuRows(submenu: HTMLElement) {
  const rows = within(submenu).getAllByRole("menuitem");
  const rowFor = (key: string) =>
    rows.find(
      (row) =>
        within(row).queryByText(genericArtifactStatusKeyLabel(key)) !== null
    );
  const walkWithArrowDown = async (): Promise<(Element | null)[]> => {
    rows[0]?.focus();
    const walked = [globalThis.document.activeElement];
    for (let step = 1; step < rows.length; step += 1) {
      const from = globalThis.document.activeElement;
      fireEvent.keyDown(from ?? submenu, { key: "ArrowDown" });
      await waitFor(() => {
        if (globalThis.document.activeElement === from) {
          throw new Error("Expected ArrowDown to move focus");
        }
      });
      walked.push(globalThis.document.activeElement);
    }
    return walked;
  };
  return { rowFor, rows, walkWithArrowDown };
}
