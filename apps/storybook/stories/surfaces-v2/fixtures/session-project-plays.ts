import { SESSIONS_NOUN } from "@repo/app/agents/lib/sessions-noun";
import {
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_LABEL,
} from "@repo/app/agents/lib/sessions-table-columns";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "@repo/app/shared/bulk-actions/move-to-project-presentation";
import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { expect, screen, userEvent, waitFor, within } from "storybook/test";
import {
  findListCard,
  listRendersCards,
  selectListItems,
} from "./bulk-tag-fixtures";
import {
  listedSessionProject,
  SELECTED_SESSION_IDS,
} from "./session-project-fixtures";

/** The bulk no-project option's label (Daveth Oakhurst, ISS-13570). */
export const REMOVE_PROJECT_OPTION = "Remove project";

export async function openSessionProjectPicker(canvasElement: HTMLElement) {
  await selectListItems(canvasElement, SELECTED_SESSION_IDS);
  const rail = await within(canvasElement).findByRole("toolbar", {
    name: selectionSentence(SELECTED_SESSION_IDS.length, SESSIONS_NOUN),
  });
  const move = await within(rail).findByRole("button", {
    name: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
  });
  await waitFor(() => expect(move).toBeEnabled());
  await userEvent.click(move);
  const remove = (await screen.findByText(REMOVE_PROJECT_OPTION)).closest(
    '[role="menuitem"], button'
  );
  if (!(remove instanceof HTMLElement)) {
    throw new Error("Expected the Remove project option");
  }
  return remove;
}

export async function showSessionColumn(
  canvasElement: HTMLElement,
  name: string
) {
  const canvas = within(canvasElement);
  const cards = await listRendersCards(canvasElement);
  // The toolbar's width determines the title independently of the list layout.
  await userEvent.click(
    canvas.queryByRole("button", { name: "Options" }) ??
      (await canvas.findByRole("button", { name: "View" }))
  );
  const column = await screen.findByRole("menuitem", { name });
  const visibility = within(column).getByRole("switch");
  if (visibility.getAttribute("aria-checked") !== "true") {
    await userEvent.click(column);
  }
  await waitFor(() => expect(visibility).toBeChecked());
  await userEvent.keyboard("{Escape}");
  if (!cards) {
    await waitFor(() =>
      expect(canvas.getByRole("columnheader", { name })).toBeVisible()
    );
  }
}

export function sessionRow(canvasElement: HTMLElement, id: string) {
  const row = canvasElement.querySelector<HTMLElement>(
    `[data-grid-row-id="${id}"]`
  );
  if (!row) {
    throw new Error(`Expected session row ${id}`);
  }
  return row;
}

/** Verify the cleared list refetched before activating the real toast action. */
export async function removeSessionProjectsAndUndo(
  canvas: HTMLElement,
  removalToast: string
) {
  await showSessionColumn(canvas, SESSIONS_PROJECTS_COLUMN_LABEL);
  await expectSessionProjects(canvas, [
    listedSessionProject.name,
    listedSessionProject.name,
  ]);
  await userEvent.click(await openSessionProjectPicker(canvas));
  await waitFor(() => expect(screen.getByText(removalToast)).toBeVisible());
  await expectSessionProjects(canvas, [null, null]);
  await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
}

/** Assert the same Owning project values in the production card and grid. */
export async function expectSessionProjects(
  canvas: HTMLElement,
  projects: readonly [string | null, string | null]
) {
  const cards = await listRendersCards(canvas);
  for (const [index, project] of projects.entries()) {
    const id = SELECTED_SESSION_IDS[index];
    if (!id) {
      throw new Error("Expected two selected fixture sessions");
    }
    const row = cards ? await findListCard(canvas, id) : sessionRow(canvas, id);
    const getProjectField = () => {
      if (cards) {
        return within(row).getByText(SESSIONS_PROJECTS_COLUMN_LABEL)
          .nextElementSibling;
      }
      return row.querySelector<HTMLElement>(
        `[data-column-id="${SESSIONS_PROJECTS_COLUMN_ID}"]`
      );
    };
    await waitFor(async () => {
      const field = getProjectField();
      if (!(field instanceof HTMLElement)) {
        throw new Error(`Expected an Owning project field for ${id}`);
      }
      if (project === null) {
        await expect(
          within(field).getByRole("combobox", {
            name: "Project: Select project…",
          })
        ).toBeVisible();
      } else {
        await expect(within(field).getByText(project)).toBeVisible();
        if (!cards) {
          field.scrollIntoView?.({ block: "nearest", inline: "nearest" });
        }
      }
    });
  }
}
