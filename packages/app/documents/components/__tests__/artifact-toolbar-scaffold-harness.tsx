import {
  AttachmentPurpose,
  AttachmentPurposeSelector,
  buildInlineAttachmentRef,
  type FileAttachment,
} from "@repo/api/src/types/attachment";
import type { DocumentType } from "@repo/api/src/types/document";
import { editorBodyClassName } from "@repo/app/documents/components/editor-body-status-region";
import { ATTACH_FILES_LABEL } from "@repo/app/shared/lib/attach-files-label";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render, screen } from "@testing-library/react";
import { type Mock, vi } from "vitest";
import { DocumentEditorScaffold } from "../document-editor-scaffold";
import {
  collaboratorsRoute,
  DOCUMENT_ID,
  DOCUMENT_PATH,
  documentDetail,
  PROJECT,
  pickerRoutes,
} from "./document-shell-details-fixtures";

export const SPEC: FileAttachment = {
  id: "attachment-1",
  artifactId: DOCUMENT_ID,
  filename: "spec.pdf",
  mimeType: "application/pdf",
  sizeBytes: 2048,
  createdAt: "2024-01-16T10:00:00Z",
  createdById: "user-1",
  purpose: AttachmentPurpose.Context,
};
export const BODY = `See [the spec](${buildInlineAttachmentRef(SPEC.id)}).`;
export const LATEST_VERSION = 4;
export const STATUS_TRIGGER = /^Status: /;
export const ASSIGNEE_TRIGGER = /^Assignee: /;
export const TEAMMATE_OPTION = /Blake Example/;
export const HIDDEN_UNTIL_EDITOR_READY = `.${(editorBodyClassName(false) ?? "")
  .split(" ")
  .join(".")}`;

export type Recorded = { body: unknown; method: string; path: string };

export function renderScaffold({
  attachments = [SPEC],
  content = BODY,
  currentVersion = LATEST_VERSION,
  type,
}: {
  attachments?: FileAttachment[];
  content?: string;
  currentVersion?: number;
  type?: DocumentType;
} = {}): {
  document: ReturnType<typeof documentDetail>;
  onVersionChange: Mock<(version: number) => void>;
  requests: (method: string, path: string) => Recorded[];
} {
  const requests: Recorded[] = [];
  const onVersionChange = vi.fn<(version: number) => void>();
  const recorded = (route: FixtureRoute): FixtureRoute => ({
    ...route,
    respond: (context) => {
      requests.push({
        body: context.body,
        method: context.method,
        path: context.pathname,
      });
      return route.respond(context);
    },
  });
  const document = documentDetail({
    latestVersionContent: content,
    project: PROJECT,
    projectId: PROJECT.id,
    version: { ...documentDetail().version, content },
    ...(type ? { type } : {}),
  });
  render(
    <AppCoreStoryProviders
      apiRoutes={[
        recorded({
          method: "GET",
          path: `${DOCUMENT_PATH}/attachments`,
          respond: ({ searchParams }) =>
            searchParams.get("purpose") === AttachmentPurposeSelector.Context
              ? attachments
              : [],
        }),
        recorded({
          method: "DELETE",
          path: `${DOCUMENT_PATH}/attachments/*`,
          respond: () => ({ deleted: true }),
        }),
        recorded({
          method: "PUT",
          path: DOCUMENT_PATH,
          respond: () => document,
        }),
        collaboratorsRoute(),
        ...pickerRoutes,
      ]}
    >
      <TooltipProvider>
        <DocumentEditorScaffold
          currentVersion={currentVersion}
          deleteDialogTitle="PRD"
          document={document}
          onVersionChange={onVersionChange}
        />
      </TooltipProvider>
    </AppCoreStoryProviders>
  );
  return {
    document,
    onVersionChange,
    requests: (method: string, path: string) =>
      requests.filter(
        (request) => request.method === method && request.path === path
      ),
  };
}

export function topRow(): HTMLElement {
  const restore = screen.getByRole("button", { name: "Restore Version" });
  let row = screen.getByRole("button", {
    name: ATTACH_FILES_LABEL,
  }).parentElement;
  while (row && !row.contains(restore)) {
    row = row.parentElement;
  }
  if (!row) {
    throw new Error("Attach files and Restore Version share no row");
  }
  return row;
}

export function precedes(first: Element, second: Element): boolean {
  const all = [...document.body.querySelectorAll("*")];
  return all.indexOf(first) < all.indexOf(second);
}

export function toolbarRightGroup(toolbar: HTMLElement): Element {
  const right = toolbar.firstElementChild?.children.item(1);
  if (!right) {
    throw new Error("The toolbar's top row has no right group");
  }
  return right;
}
