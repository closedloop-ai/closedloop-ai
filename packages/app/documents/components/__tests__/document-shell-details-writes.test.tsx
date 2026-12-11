import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  DOCUMENT_ID,
  DOCUMENT_PATH,
  documentDetail,
  OTHER_PROJECT,
  OTHER_PROJECT_OPTION,
  PROJECT,
  PROJECT_OPTION,
  TEAMMATE,
} from "./document-shell-details-fixtures";
import { renderDetails, row } from "./document-shell-details-render";

const SET_DUE_DATE = /Set Due date/;
const TEAMMATE_OPTION = /Blake Example/;

describe("DocumentShellDetails writes (ISS-12859 Req 2)", () => {
  it("writes a picked owner as the document's assignee", async () => {
    const { writes } = renderDetails({
      document: documentDetail({ project: PROJECT, projectId: PROJECT.id }),
    });
    const user = userEvent.setup();

    await user.click(within(row(DetailsFieldId.Owner)).getByRole("button"));
    await user.click(
      await screen.findByRole("option", { name: TEAMMATE_OPTION })
    );

    await waitFor(() =>
      expect(writes("PUT", DOCUMENT_PATH)).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            assigneeId: TEAMMATE.id,
            surface: ArtifactStatusEditSurface.Detail,
          }),
        }),
      ])
    );
    expect(
      within(row(DetailsFieldId.Owner)).getByRole("button", {
        name: `Owner: ${TEAMMATE.firstName} ${TEAMMATE.lastName}`,
      })
    ).toBeInTheDocument();
  });

  it("shows an unset priority as none and offers the clear", async () => {
    renderDetails({ document: documentDetail({ priority: null }) });
    const user = userEvent.setup();
    const priority = row(DetailsFieldId.Priority);

    expect(priority).toHaveTextContent(NO_PRIORITY_LABEL);
    await user.click(within(priority).getByRole("button"));

    expect(
      await screen.findByRole("menuitem", { name: NO_PRIORITY_LABEL })
    ).toBeInTheDocument();
  });

  it("writes a picked due date from the Details surface", async () => {
    const { writes } = renderDetails();
    const user = userEvent.setup();

    await user.click(
      within(row(DetailsFieldId.DueDate)).getByRole("button", {
        name: SET_DUE_DATE,
      })
    );
    await user.click(within(await screen.findByRole("dialog")).getByText("20"));

    await waitFor(() => expect(writes("PUT", DOCUMENT_PATH)).toHaveLength(1));
    const { body } = writes("PUT", DOCUMENT_PATH)[0] ?? {};
    expect(body).toMatchObject({ surface: ArtifactStatusEditSurface.Detail });
    expect(body).toHaveProperty("dueDate");
    const saved = new Date((body as { dueDate: string }).dueDate);
    expect(saved.getUTCDate()).toBe(20);
    expect(saved.getUTCHours()).toBe(0);
  });

  it("says a refused due date write failed beside the row", async () => {
    renderDetails({
      routes: [
        {
          method: "PUT",
          path: DOCUMENT_PATH,
          respond: () => null,
          status: 400,
        },
      ],
    });
    const user = userEvent.setup();

    await user.click(
      within(row(DetailsFieldId.DueDate)).getByRole("button", {
        name: SET_DUE_DATE,
      })
    );
    await user.click(within(await screen.findByRole("dialog")).getByText("20"));

    expect(
      await within(row(DetailsFieldId.DueDate)).findByRole("alert")
    ).toHaveTextContent(INLINE_EDIT_SAVE_ERROR_MESSAGE);
  });

  it("files the document into a picked project", async () => {
    const { writes } = renderDetails();
    const user = userEvent.setup();

    await user.click(within(row(DetailsFieldId.Project)).getByRole("combobox"));
    await user.click(
      await screen.findByRole("option", { name: PROJECT_OPTION })
    );

    await waitFor(() =>
      expect(writes("POST", "/artifact-links/batch-move")).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            artifactId: DOCUMENT_ID,
            targetProjectId: PROJECT.id,
            expectedProjectId: null,
          }),
        }),
      ])
    );
  });

  it("moves the document to another project", async () => {
    const { writes } = renderDetails({
      document: documentDetail({ project: PROJECT, projectId: PROJECT.id }),
    });
    const user = userEvent.setup();

    await user.click(within(row(DetailsFieldId.Project)).getByRole("combobox"));
    await user.click(
      await screen.findByRole("option", { name: OTHER_PROJECT_OPTION })
    );

    await waitFor(() =>
      expect(writes("POST", "/artifact-links/batch-move")).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            targetProjectId: OTHER_PROJECT.id,
            expectedProjectId: PROJECT.id,
          }),
        }),
      ])
    );
  });

  it("clears the document's project", async () => {
    const { writes } = renderDetails({
      document: documentDetail({ project: PROJECT, projectId: PROJECT.id }),
    });
    const user = userEvent.setup();

    await user.click(within(row(DetailsFieldId.Project)).getByRole("combobox"));
    await user.click(
      await screen.findByRole("option", { name: "Clear selection" })
    );

    await waitFor(() =>
      expect(writes("POST", "/artifact-links/batch-move")).toEqual([
        expect.objectContaining({
          body: expect.objectContaining({
            targetProjectId: null,
            expectedProjectId: PROJECT.id,
          }),
        }),
      ])
    );
  });
});
