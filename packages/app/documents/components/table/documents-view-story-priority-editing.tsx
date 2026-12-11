import type { Priority } from "@repo/api/src/types/common";
import { type ComponentProps, useState } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { DocumentsView } from "./documents-view";

export function PriorityEditingDocumentsView(
  props: ComponentProps<typeof DocumentsView>
) {
  const [documents, setDocuments] = useState(props.documents);
  const updatePriority = (itemId: string, priority: Priority | null) => {
    setDocuments((current) =>
      current.map((document) =>
        document.id === itemId ? { ...document, priority } : document
      )
    );
  };
  return (
    <DocumentsView
      {...props}
      documents={documents}
      editHandlers={{ onUpdatePriority: updatePriority }}
    />
  );
}

export async function playPriorityEditing(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  const body = within(canvasElement.ownerDocument.body);
  await userEvent.click(canvas.getByRole("button", { name: "Priority: High" }));
  const urgent = await body.findByRole("menuitem", { name: "Urgent" });
  await waitFor(() => expect(urgent).toBeVisible());
  await userEvent.click(urgent);
  await waitFor(() => expect(body.queryByRole("menu")).toBeNull());
  await waitFor(() =>
    expect(
      canvas.getByRole("button", { name: "Priority: Urgent" })
    ).toBeVisible()
  );
  await expect(
    canvas.queryByRole("button", { name: "Priority: High" })
  ).toBeNull();
}
