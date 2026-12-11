// @vitest-environment jsdom

import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  DocumentStatus,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { ArtifactListCell } from "@repo/app/artifacts/components/artifact-list-cells";
import { ISSUE_PROJECT_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type {
  FixtureRequestContext,
  FixtureRoute,
} from "@repo/app/shared/storybook/fixture-fetch";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

const DOCUMENT_ID = "11111111-1111-4111-8111-111111111111";
const CURRENT = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Current project",
  slug: "PRO-1",
};
const OTHER = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Other project",
  slug: "PRO-2",
};
const OTHER_OPTION = /^Other project/;
const CLEAR_ITEM_NAME = "Clear selection";

type Received = unknown[];

function documentWith(
  overrides: Partial<DocumentWithProject> = {}
): DocumentWithProject {
  return createMockDocument({
    id: DOCUMENT_ID,
    project: { id: CURRENT.id, name: CURRENT.name },
    projectId: CURRENT.id,
    ...overrides,
  });
}

function withSingleWrite(single: boolean): Partial<DocumentWithProject> {
  return {
    statusMutation: {
      allowedStatuses: [DocumentStatus.Draft],
      expectedStatusField: "expectedStatus",
      expectedStatusByIdField: "expectedStatusById",
      permissions: {
        [DocumentStatusMutationOperation.Single]: single,
        [DocumentStatusMutationOperation.Bulk]: single,
      },
    },
  };
}

function renderProjectCell(
  document: DocumentWithProject,
  received: Received,
  moveRoute: Partial<FixtureRoute> = {}
) {
  return render(
    <AppCoreStoryProviders
      apiRoutes={[
        { method: "GET", path: "/projects", respond: () => [CURRENT, OTHER] },
        {
          method: "POST",
          path: "/artifact-links/batch-move",
          respond: (context: FixtureRequestContext) => {
            received.push(context.body);
            return {
              movedArtifacts: [
                { id: DOCUMENT_ID, type: ArtifactType.Document },
              ],
            };
          },
          ...moveRoute,
        },
      ]}
    >
      <ArtifactListCell
        columnId={ISSUE_PROJECT_COLUMN_ID}
        document={document}
        editHandlers={{}}
      />
    </AppCoreStoryProviders>
  );
}

describe("Artifact list Project cell (ISS-14378)", { timeout: 30_000 }, () => {
  it("opens the shared project picker and moves the row to the chosen project", async () => {
    const received: Received = [];
    renderProjectCell(documentWith(withSingleWrite(true)), received);

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: OTHER_OPTION }));

    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toEqual({
      artifactId: DOCUMENT_ID,
      targetProjectId: OTHER.id,
      includeDownstream: false,
      expectedProjectId: CURRENT.id,
      surface: ArtifactStatusEditSurface.InlineCell,
    });
  });

  it("clears the row's project", async () => {
    const received: Received = [];
    renderProjectCell(documentWith(), received);

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(
      await screen.findByRole("option", { name: CLEAR_ITEM_NAME })
    );

    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({
      artifactId: DOCUMENT_ID,
      targetProjectId: null,
      expectedProjectId: CURRENT.id,
    });
  });

  it("sets a project on a projectless row", async () => {
    const received: Received = [];
    renderProjectCell(
      documentWith({ project: null, projectId: null }),
      received
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: OTHER_OPTION }));

    await waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]).toMatchObject({
      targetProjectId: OTHER.id,
      expectedProjectId: null,
    });
  });

  it("keeps the confirmed project when the move is refused", async () => {
    const received: Received = [];
    const view = renderProjectCell(documentWith(), received, {
      status: 409,
    });

    const user = userEvent.setup();
    const trigger = screen.getByRole("combobox");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: OTHER_OPTION }));

    await waitFor(() => expect(received).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("combobox")).toBeEnabled());
    expect(within(view.container).getByText(CURRENT.name)).toBeInTheDocument();
    expect(within(view.container).queryByText(OTHER.name)).toBeNull();
  });

  it("exposes no edit control on a row the user cannot update", () => {
    const view = renderProjectCell(documentWith(withSingleWrite(false)), []);

    expect(within(view.container).queryByRole("combobox")).toBeNull();
    expect(within(view.container).queryByRole("button")).toBeNull();
    expect(within(view.container).getByText(CURRENT.name)).toBeInTheDocument();
  });
});
