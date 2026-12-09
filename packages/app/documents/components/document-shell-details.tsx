"use client";

import type { DirectArtifactCollaborators } from "@repo/api/src/types/artifact-collaborators";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { ArtifactPriorityEditor } from "@repo/app/documents/components/artifact-priority/artifact-priority-editor";
import { useDocumentShellCollaborators } from "@repo/app/documents/hooks/use-document-shell-collaborators";
import { collaboratorPeopleFromSource } from "@repo/app/shared/components/collaborators";
import type { LinkedArtifactTableGroup } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-linked-artifacts-table";
import { personValue } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-cells";
import {
  type DetailsField,
  DetailsFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  DetailsTabArtifactType,
  type DetailsTabConfig,
  DetailsTabFieldId,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { DetailsTabSections } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-sections";
import {
  automaticField,
  copyField,
  dateTimeField,
  readOnlyField,
} from "@repo/app/shared/lib/details-field-constructors";
import { DETAILS_UNAVAILABLE_LABEL } from "@repo/app/shared/lib/details-lock-copy";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import { DocumentLinkedArtifactGroupsScope } from "./document-linked-artifact-groups-scope";
import { DocumentShellCustomFieldRows } from "./document-shell-details-custom-fields";
import type { DocumentShellDetailsMetadata } from "./document-shell-details-values";
import {
  documentDueDateRow,
  documentOwnerRow,
  documentPriorityRow,
  documentProjectRow,
  documentStatusRow,
  documentTagsRow,
} from "./document-shell-details-write-rows";
import type { ResolvedLinksRead } from "./resolved-linked-artifact-groups-scope";

export function DocumentShellDetails({
  active,
  document,
  linksRead,
  metadata,
}: Readonly<{
  active: boolean;
  document: DocumentDetail;
  linksRead?: ResolvedLinksRead;
  metadata: DocumentShellDetailsMetadata;
}>) {
  const { collaborators } = useDocumentShellCollaborators(document.id, active);
  return (
    <DocumentShellCustomFieldRows active={active} document={document}>
      {(customFieldRows) => (
        <DocumentLinkedArtifactGroupsScope
          active={active}
          artifactId={document.id}
          read={linksRead}
        >
          {(linked, linkedFailed) => (
            <DetailsTabSections
              config={documentShellDetailsConfig({
                collaborators,
                customFieldRows,
                document,
                linked,
                linkedFailed,
                metadata,
              })}
              priorityEditor={ArtifactPriorityEditor}
            />
          )}
        </DocumentLinkedArtifactGroupsScope>
      )}
    </DocumentShellCustomFieldRows>
  );
}

export function documentShellDetailsConfig({
  collaborators,
  customFieldRows,
  document,
  linked = [],
  linkedFailed = false,
  metadata,
}: {
  collaborators: DirectArtifactCollaborators;
  customFieldRows: readonly DetailsField[];
  document: DocumentDetail;
  linked?: readonly LinkedArtifactTableGroup[];
  linkedFailed?: boolean;
  metadata: DocumentShellDetailsMetadata;
}): DetailsTabConfig {
  const field = DetailsFieldId;
  return {
    type: DetailsTabArtifactType.Document,
    customFieldsProject: null,
    base: {
      core: [
        readOnlyField(field.Name, "Name", {
          kind: "text",
          text: document.title,
        }),
        copyField(field.Slug, "Slug", document.slug),
        documentStatusRow(document, metadata),
        documentOwnerRow(document, metadata),
        automaticField(field.Collaborators, "Collaborators", {
          kind: "people",
          people: collaboratorPeopleFromSource(collaborators),
          availability: collaborators.availability,
        }),
        documentPriorityRow(metadata),
        documentDueDateRow(document),
        documentProjectRow(document),
        documentTagsRow(document),
        automaticField(
          field.CreatedBy,
          "Created by",
          personValue(document.createdBy)
        ),
        dateTimeField(field.CreatedAt, "Created at", document.createdAt),
        dateTimeField(field.Updated, "Updated at", document.updatedAt),
        automaticField(DetailsTabFieldId.CurrentVersion, "Current version", {
          kind: "text",
          mono: true,
          text: String(document.latestVersion),
        }),
      ],
      customFields: customFieldRows,
      linkRows: [],
      linked,
      ...(linkedFailed ? { linkedUnavailable: DETAILS_UNAVAILABLE_LABEL } : {}),
      viewerReasons: {
        "desktop-offline": DETAILS_UNAVAILABLE_LABEL,
        "no-permission": DETAILS_UNAVAILABLE_LABEL,
      },
      saveErrorLabel: INLINE_EDIT_SAVE_ERROR_MESSAGE,
      readOnlyName: (label, reason) => `${label}: ${reason}`,
    },
  };
}
