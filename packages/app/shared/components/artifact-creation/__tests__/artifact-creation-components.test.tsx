import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ArtifactCreationDialog } from "../artifact-creation-dialog";
import {
  type ArtifactCreationSchema,
  CreationFieldPlacement,
  type CreationFieldValue,
} from "../artifact-creation-schema";
import { ArtifactTypePicker } from "../artifact-type-picker";

vi.mock("@repo/rich-text", async () => ({
  RichTextEditor: (
    await import("@repo/app/shared/test-fixtures/rich-text-editor-stub")
  ).RichTextEditorStub,
}));

const SCHEMA: ArtifactCreationSchema = {
  noun: "artifact",
  description: "Create an artifact.",
  fields: [
    {
      id: "artifact-type",
      kind: "choice",
      label: "Artifact type",
      options: [
        { label: "Document", value: "Document" },
        { label: "Issue", value: "Issue" },
      ],
      placement: CreationFieldPlacement.Property,
      required: true,
      searchLabel: "Set artifact type…",
    },
  ],
};
const ISSUE_OPTION = /Issue/;
const DOCUMENT_OPTION = /Document/;

function DirectDialog({ onSubmit }: { onSubmit: () => void }) {
  const [title, setTitle] = useState("");
  const [value, setValue] = useState<CreationFieldValue>(null);
  return (
    <ArtifactCreationDialog
      body=""
      onBodyChange={() => undefined}
      onOpenChange={() => undefined}
      onSubmit={onSubmit}
      onTitleChange={setTitle}
      onValueChange={(_fieldId, next) => setValue(next)}
      open
      schema={SCHEMA}
      title={title}
      values={{ "artifact-type": value }}
    />
  );
}

describe("AC-4 independent generic creation components", () => {
  it("requires schema fields before the direct dialog calls its submit port", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<DirectDialog onSubmit={onSubmit} />);

    const create = screen.getByRole("button", { name: "Create artifact" });
    await user.type(
      screen.getByRole("textbox", { name: "Artifact title" }),
      "Plan"
    );
    expect(create).toHaveAttribute("aria-disabled", "true");
    expect(onSubmit).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Set artifact type… Required" })
    );
    await user.click(await screen.findByRole("option", { name: ISSUE_OPTION }));
    await user.keyboard("{Escape}");
    expect(create).toHaveAttribute("aria-disabled", "false");
    await user.click(create);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("lets the direct type picker emit the selected schema value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <ArtifactTypePicker
        onChange={onChange}
        options={
          SCHEMA.fields[0]?.kind === "choice" ? SCHEMA.fields[0].options : []
        }
        value={null}
      />
    );

    await user.click(
      screen.getByRole("button", { name: "Set artifact type… Required" })
    );
    await user.click(
      await screen.findByRole("option", { name: DOCUMENT_OPTION })
    );
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Document");
  });
});
