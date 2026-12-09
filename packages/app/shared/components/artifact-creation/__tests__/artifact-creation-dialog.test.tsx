import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ArtifactCreationStoryHost,
  type ArtifactCreationStoryHostProps,
  CreationOutcome,
  FIXTURE_CREATE_FAILURE,
} from "../artifact-creation-story-fixtures";

vi.mock("@repo/rich-text", async () => ({
  RichTextEditor: (
    await import("@repo/app/shared/test-fixtures/rich-text-editor-stub")
  ).RichTextEditorStub,
}));

const FLOW = { timeout: 30_000 };
const TITLE = "Artifact title";
const CREATE = "Create artifact";
const TYPE_PICKER = "Set artifact type… Required";
const ISSUE_OPTION = /Issue/;

const DISCARD = {
  discardLabel: "Discard",
  keepLabel: "Keep editing",
  title: "Discard this artifact?",
};

function renderHost(overrides: Partial<ArtifactCreationStoryHostProps> = {}) {
  const onCreated = vi.fn();
  render(
    <ArtifactCreationStoryHost
      createMore={false}
      defaultExpanded={false}
      failureMessage={FIXTURE_CREATE_FAILURE}
      initialBody=""
      initialTitle=""
      initialValues={{}}
      onCreated={onCreated}
      outcome={CreationOutcome.Succeed}
      readOnly={false}
      startOpen
      {...overrides}
    />
  );
  return { onCreated, user: userEvent.setup() };
}

describe("ArtifactCreationDialog", FLOW, () => {
  it("focuses the title on open and enables Create only with a title and every required field", async () => {
    const { user } = renderHost();
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: TITLE })).toHaveFocus()
    );
    const create = screen.getByRole("button", { name: CREATE });
    expect(create).toHaveAttribute("aria-disabled", "true");
    await user.keyboard("Intake checklist");
    expect(create).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("button", { name: TYPE_PICKER }));
    await user.click(await screen.findByRole("option", { name: ISSUE_OPTION }));
    await user.keyboard("{Escape}");
    expect(create).toHaveAttribute("aria-disabled", "false");
  });

  // ISS-14493 IL-7, Daveth Oakhurst 2026-11-24 ("option 2"): a pointer click on
  // the held Create is a submit attempt.
  it("IL-7 a click on the held Create marks the missing required field and creates nothing", async () => {
    const { onCreated, user } = renderHost({ initialTitle: "Intake" });
    const create = screen.getByRole("button", { name: CREATE });
    const typePicker = screen.getByRole("button", { name: TYPE_PICKER });
    expect(create).toHaveAttribute("aria-disabled", "true");
    expect(typePicker).not.toHaveClass("text-destructive");

    await user.click(create);

    expect(typePicker).toHaveClass("text-destructive");
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("closes an open picker with Escape before it closes the composer", async () => {
    const { user } = renderHost();
    await user.click(screen.getByRole("button", { name: TYPE_PICKER }));
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("creates with Enter in the title and Cmd+Enter in the description", async () => {
    const { onCreated, user } = renderHost({
      createMore: true,
      initialValues: { "artifact-type": "Issue" },
    });
    await user.type(screen.getByRole("textbox", { name: TITLE }), "First");
    await user.keyboard("{Enter}");
    expect(onCreated).toHaveBeenLastCalledWith("First");
    await user.type(screen.getByRole("textbox", { name: TITLE }), "Second");
    await user.click(
      screen.getByRole("textbox", { name: "Artifact description" })
    );
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    expect(onCreated).toHaveBeenLastCalledWith("Second");
  });

  it("does not create on an Enter that confirms an IME candidate", async () => {
    const { onCreated, user } = renderHost({
      initialValues: { "artifact-type": "Issue" },
    });
    const title = screen.getByRole("textbox", { name: TITLE });
    await user.type(title, "Intake");
    fireEvent.keyDown(title, { isComposing: true, key: "Enter" });
    expect(onCreated).not.toHaveBeenCalled();
    fireEvent.keyDown(title, { key: "Enter" });
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("Intake"));
  });

  it("holds Close, Escape and Create while the create is in flight", async () => {
    const { user } = renderHost({
      initialTitle: "Intake",
      initialValues: { "artifact-type": "Issue" },
      outcome: CreationOutcome.Pending,
    });
    await user.click(screen.getByRole("button", { name: CREATE }));
    expect(screen.getByRole("button", { name: "Creating..." })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Close creator" })
    ).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the input and offers Try again when the create fails", async () => {
    const { user } = renderHost({
      initialTitle: "Intake",
      initialValues: { "artifact-type": "Issue" },
      outcome: CreationOutcome.Fail,
    });
    await user.click(screen.getByRole("button", { name: CREATE }));
    expect(screen.getByText(FIXTURE_CREATE_FAILURE)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("Intake");
    expect(
      screen.getByRole("textbox", { name: TITLE })
    ).toHaveAccessibleDescription(FIXTURE_CREATE_FAILURE);
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("returns focus to the action that opened it", async () => {
    const { user } = renderHost({ startOpen: false });
    await user.click(screen.getByRole("button", { name: "Add artifact" }));
    await screen.findByRole("dialog");
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add artifact" })).toHaveFocus()
    );
  });

  it("asks before closing over unsaved input when the host asks for it, and never with nothing typed", async () => {
    const { user } = renderHost({ confirmDiscard: true });
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Add artifact" }));
    await user.type(
      await screen.findByRole("textbox", { name: TITLE }),
      "Unsaved"
    );
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    const confirm = await screen.findByRole("dialog", { name: DISCARD.title });
    await user.click(
      within(confirm).getByRole("button", { name: DISCARD.keepLabel })
    );
    expect(screen.getByRole("textbox", { name: TITLE })).toHaveValue("Unsaved");
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    await user.click(
      within(
        await screen.findByRole("dialog", { name: DISCARD.title })
      ).getByRole("button", { name: DISCARD.discardLabel })
    );
    await waitFor(() =>
      expect(screen.queryByRole("textbox", { name: TITLE })).toBeNull()
    );
  });

  it("AC-2 toggling Create more alone does not make the draft dirty", async () => {
    const { user } = renderHost({ confirmDiscard: true });
    await user.click(screen.getByRole("switch", { name: "Create more" }));
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("dialog", { name: DISCARD.title })).toBeNull();
  });

  it("AC-2 launch values are the clean draft baseline", async () => {
    const { user } = renderHost({
      confirmDiscard: true,
      initialTitle: "Starting title",
      initialBody: "Starting body",
      initialValues: { "artifact-type": "Issue" },
    });
    await user.click(screen.getByRole("button", { name: "Close creator" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByRole("dialog", { name: DISCARD.title })).toBeNull();
  });

  it("shows read-only fields without letting them change", () => {
    renderHost({ initialValues: { owner: "Jordan Lee" }, readOnly: true });
    expect(
      screen.getByRole("button", { name: "Assign owner…" })
    ).toBeDisabled();
  });
});
