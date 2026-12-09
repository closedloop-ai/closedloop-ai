import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusReadOnlyReason } from "@repo/api/src/types/artifact-status-contract";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { artifactStatusReadOnlyReasonCopy } from "@repo/app/shared/components/artifact-status/artifact-status-editor";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  DETAILS_TAB_FIELD_GROUPS_SELECTOR,
  DetailsTabFieldId,
  DetailsTabGroupId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { automaticReason } from "@repo/app/shared/lib/details-lock-copy";
import { waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  collaboratorsRoute,
  documentDetail,
} from "./document-shell-details-fixtures";
import { renderDetails, row } from "./document-shell-details-render";

const CREATOR = {
  id: "user-1",
  email: "ada@example.test",
  firstName: "Ada",
  lastName: "Lovelace",
  avatarUrl: null,
};

const PRD_799_ROWS = [
  DetailsFieldId.Name,
  DetailsFieldId.Slug,
  DetailsFieldId.Status,
  DetailsFieldId.Owner,
  DetailsFieldId.Collaborators,
  DetailsFieldId.Priority,
  DetailsFieldId.DueDate,
  DetailsFieldId.Project,
  DetailsFieldId.Tags,
  DetailsFieldId.CreatedBy,
  DetailsFieldId.CreatedAt,
  DetailsFieldId.Updated,
];

const DOCUMENT_TYPES = [
  DocumentType.Doc,
  DocumentType.Template,
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Feature,
];

async function collaboratorsDrawn() {
  await waitFor(() => row(DetailsFieldId.Collaborators));
}

function groupRowIds(groupId: string): string[] {
  const group = document.querySelector(`[data-details-group="${groupId}"]`);
  return [...(group?.querySelectorAll("[data-details-field]") ?? [])].map(
    (element) => element.getAttribute("data-details-field") ?? ""
  );
}

describe("DocumentShellDetails rows (ISS-12859)", () => {
  it.each(DOCUMENT_TYPES)(
    "draws a %s's Artifact details in PRD-799 order and its Current version",
    async (type) => {
      renderDetails({
        document: documentDetail({ type, createdBy: CREATOR }),
      });

      await collaboratorsDrawn();
      expect(groupRowIds(DetailsTabGroupId.ArtifactDetails)).toEqual(
        PRD_799_ROWS
      );
      expect(groupRowIds("document-details")).toEqual([
        DetailsTabFieldId.CurrentVersion,
      ]);
      expect(
        within(row(DetailsTabFieldId.CurrentVersion)).getByText("4")
      ).toBeInTheDocument();
    }
  );

  it("draws no Repositories row and no type row", async () => {
    renderDetails({
      document: documentDetail({ createdBy: CREATOR }),
    });

    await collaboratorsDrawn();
    const drawn = [
      ...document.querySelectorAll(
        `${DETAILS_TAB_FIELD_GROUPS_SELECTOR} [data-details-field]`
      ),
    ].map((element) => element.getAttribute("data-details-field"));
    expect(drawn).toEqual([...PRD_799_ROWS, DetailsTabFieldId.CurrentVersion]);
    expect(drawn).not.toContain(DetailsFieldId.Repository);
  });

  it("leaves out an empty automatic row and keeps every unset editable one", async () => {
    const { writes } = renderDetails({
      document: documentDetail({
        assignee: null,
        createdBy: null,
        dueDate: null,
        priority: null,
        project: null,
        projectId: null,
      }),
      routes: [collaboratorsRoute([])],
    });

    await waitFor(() =>
      expect(writes("GET", "/artifacts/collaborators")).toHaveLength(1)
    );
    await waitFor(() =>
      expect(
        document.querySelector(
          `[data-details-field="${DetailsFieldId.Collaborators}"]`
        )
      ).toBeNull()
    );
    expect(
      document.querySelector(
        `[data-details-field="${DetailsFieldId.CreatedBy}"]`
      )
    ).toBeNull();
    for (const id of [
      DetailsFieldId.DueDate,
      DetailsFieldId.Priority,
      DetailsFieldId.Project,
      DetailsFieldId.Owner,
    ]) {
      expect(row(id)).toBeInTheDocument();
    }
  });

  it("carries the automatic reason on Slug, Created at and Current version", () => {
    renderDetails();

    for (const id of [
      DetailsFieldId.Slug,
      DetailsFieldId.CreatedAt,
      DetailsTabFieldId.CurrentVersion,
    ]) {
      expect(row(id)).toHaveAccessibleDescription(automaticReason);
    }
  });
});

describe("DocumentShellDetails status (ISS-12859, PRD-799 T-21)", () => {
  it("draws an Executed document on the done root", () => {
    renderDetails({
      document: documentDetail({ status: DocumentStatus.Executed }),
    });

    expect(row(DetailsFieldId.Status)).toHaveTextContent(
      ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Done]
    );
  });

  it("draws a blocked Issue on the in-progress root", () => {
    renderDetails({
      document: documentDetail({
        type: DocumentType.Feature,
        status: IssueStatus.Blocked,
      }),
    });

    expect(row(DetailsFieldId.Status)).toHaveTextContent(
      ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InProgress]
    );
  });

  it("offers the status editor when the server permits the write", () => {
    renderDetails();

    expect(
      within(row(DetailsFieldId.Status)).getByRole("button", {
        name: `Status: ${artifactStatusLabel(
          documentStatusFacet(DocumentType.Prd, DocumentStatus.Draft)
        )}`,
      })
    ).toBeInTheDocument();
  });

  it("says why the status cannot change when the server refuses the write", () => {
    renderDetails({
      document: documentDetail({
        statusMutation: {
          allowedStatuses: [],
          expectedStatusField: "expectedStatus",
          expectedStatusByIdField: "expectedStatusById",
          permissions: {
            [DocumentStatusMutationOperation.Single]: false,
            [DocumentStatusMutationOperation.Bulk]: false,
          },
        },
      }),
    });

    const status = row(DetailsFieldId.Status);
    expect(within(status).queryByRole("button")).toBeNull();
    expect(status).toHaveTextContent(
      artifactStatusReadOnlyReasonCopy(
        ArtifactStatusReadOnlyReason.NotPermitted
      )
    );
  });
});
