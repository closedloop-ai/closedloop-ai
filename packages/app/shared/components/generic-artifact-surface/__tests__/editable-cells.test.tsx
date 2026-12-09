// @vitest-environment jsdom

import { ArtifactStatus } from "@repo/app/shared/components/generic-artifact-surface/fixtures";
import type { TablePerson } from "@repo/design-system/components/ui/table-cell-primitives";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  EditableArtifactIdentityCell,
  EditableOwnerTableCell,
  EditablePeopleTableCell,
  EditableStatusTableCell,
  EditableTagsTableCell,
  EditableTextTableCell,
} from "../editable-cells";
import { artifactPeople, initialArtifactRows } from "../fixtures";
import { GenericArtifactKind } from "../generic-artifact-status";
import { openRadixMenu } from "../preview/components/__tests__/support/radix-menu";

const issueRow = initialArtifactRows[0]!;
const ottilie = fixturePerson("Ottilie Eastwick");
const pascoe = fixturePerson("Pascoe Birchall");
const sam = fixturePerson("Sam Chen");

function fixturePerson(name: string): TablePerson {
  const match = artifactPeople.find((person) => person.name === name);
  if (!match) {
    throw new Error(`Missing fixture person: ${name}`);
  }
  return match;
}

const EDIT_NAME_LABEL = `Edit artifact name for ${issueRow.slug}`;
const SEARCH_TAGS_LABEL = "Search or create tags";
const CREATE_TAG_PATTERN = /^Create tag/;
const EDIT_COLLABORATORS_PATTERN = /^Edit collaborators/;
const EDIT_STATUS_PATTERN = /^Edit status/;
const EDIT_TAGS_PATTERN = /^Edit tags/;

describe("EditableArtifactIdentityCell", () => {
  function renderIdentity() {
    const onOpen = vi.fn();
    const onTitleChange = vi.fn();
    render(
      <EditableArtifactIdentityCell
        artifact={issueRow}
        onOpen={onOpen}
        onTitleChange={onTitleChange}
      />
    );
    return { onOpen, onTitleChange };
  }

  function startEditing() {
    fireEvent.click(screen.getByRole("button", { name: EDIT_NAME_LABEL }));
    return screen.getByRole("textbox", { name: EDIT_NAME_LABEL });
  }

  it("opens the artifact from the identity button without entering edit mode", () => {
    const { onOpen } = renderIdentity();

    fireEvent.click(screen.getByText(issueRow.title));

    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("saves the trimmed title on Enter and leaves edit mode", () => {
    const { onTitleChange } = renderIdentity();
    const input = startEditing();

    fireEvent.change(input, { target: { value: "  Renamed artifact  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onTitleChange).toHaveBeenCalledExactlyOnceWith("Renamed artifact");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("saves on blur", () => {
    const { onTitleChange } = renderIdentity();
    const input = startEditing();

    fireEvent.change(input, { target: { value: "Blurred title" } });
    fireEvent.blur(input);

    expect(onTitleChange).toHaveBeenCalledExactlyOnceWith("Blurred title");
  });

  it("discards the draft on Escape and restores the original title", () => {
    const { onTitleChange } = renderIdentity();
    const input = startEditing();

    fireEvent.change(input, { target: { value: "Discarded" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onTitleChange).not.toHaveBeenCalled();
    expect(screen.getByText(issueRow.title)).toBeTruthy();
    expect(startEditing()).toHaveProperty("value", issueRow.title);
  });

  it("ignores other keys while editing", () => {
    const { onTitleChange } = renderIdentity();
    const input = startEditing();

    fireEvent.keyDown(input, { key: "a" });

    expect(onTitleChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: EDIT_NAME_LABEL })).toBe(input);
  });

  it("refuses a blank title: no save, the original title comes back", () => {
    const { onTitleChange } = renderIdentity();
    const input = startEditing();

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onTitleChange).not.toHaveBeenCalled();
    expect(screen.getByText(issueRow.title)).toBeTruthy();
  });

  it("focuses and selects the input when editing starts", () => {
    renderIdentity();
    const input = startEditing();

    expect(document.activeElement).toBe(input);
  });
});

describe("EditableOwnerTableCell", () => {
  it("names the current owner on the trigger and checks that radio item", () => {
    render(
      <EditableOwnerTableCell
        onChange={vi.fn()}
        options={artifactPeople}
        owner={pascoe}
      />
    );
    const trigger = screen.getByRole("button", {
      name: `Edit owner, currently ${pascoe.name}`,
    });

    openRadixMenu(trigger);

    const checked = screen
      .getAllByRole("menuitemradio")
      .filter((item) => item.getAttribute("aria-checked") === "true");
    expect(checked).toHaveLength(1);
    expect(checked[0]?.textContent?.endsWith(pascoe.name)).toBe(true);
  });

  it("reports the chosen person as the new owner", () => {
    const onChange = vi.fn();
    render(
      <EditableOwnerTableCell
        onChange={onChange}
        options={artifactPeople}
        owner={null}
      />
    );

    openRadixMenu(
      screen.getByRole("button", { name: "Edit owner, currently empty" })
    );
    fireEvent.click(personOption(screen.getAllByRole("menuitemradio"), sam));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(sam);
  });
});

function personOption(
  options: readonly HTMLElement[],
  person: TablePerson
): HTMLElement {
  const match = options.find((option) =>
    option.textContent?.endsWith(person.name)
  );
  if (!match) {
    throw new Error(`Expected an option for ${person.name}`);
  }
  return match;
}

function popoverOptions(): HTMLElement[] {
  const dialog = screen.getByRole("dialog");
  return Array.from(dialog.querySelectorAll<HTMLElement>("button"));
}

describe("EditablePeopleTableCell", () => {
  function renderPeople(people: readonly TablePerson[]) {
    const onChange = vi.fn();
    render(
      <EditablePeopleTableCell
        onChange={onChange}
        options={artifactPeople}
        people={people}
      />
    );
    return { onChange };
  }

  it("labels an empty selection as none", () => {
    renderPeople([]);

    expect(
      screen.getByRole("button", { name: "Edit collaborators: none" })
    ).toBeTruthy();
  });

  it("lists selected names in the trigger label", () => {
    renderPeople([ottilie, pascoe]);

    expect(
      screen.getByRole("button", {
        name: `Edit collaborators: ${ottilie.name}, ${pascoe.name}`,
      })
    ).toBeTruthy();
  });

  it("appends an unselected person", () => {
    const { onChange } = renderPeople([ottilie]);

    fireEvent.click(
      screen.getByRole("button", { name: EDIT_COLLABORATORS_PATTERN })
    );
    fireEvent.click(personOption(popoverOptions(), sam));

    expect(onChange).toHaveBeenCalledExactlyOnceWith([ottilie, sam]);
  });

  it("removes a person who is already selected", () => {
    const { onChange } = renderPeople([ottilie, pascoe]);

    fireEvent.click(
      screen.getByRole("button", { name: EDIT_COLLABORATORS_PATTERN })
    );
    fireEvent.click(personOption(popoverOptions(), ottilie));

    expect(onChange).toHaveBeenCalledExactlyOnceWith([pascoe]);
  });
});

describe("EditableStatusTableCell", () => {
  it("names the current status on an editable row", () => {
    render(<EditableStatusTableCell artifact={issueRow} onChange={vi.fn()} />);

    expect(
      screen.getByRole("button", { name: "Edit status, currently In review" })
    ).toBeTruthy();
  });

  it("maps a committed canonical target back to the fixture status", () => {
    const onChange = vi.fn();
    render(<EditableStatusTableCell artifact={issueRow} onChange={onChange} />);

    openRadixMenu(
      screen.getByRole("button", { name: "Edit status, currently In review" })
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "Done" }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(ArtifactStatus.Done);
  });

  it("offers no edit label on a row whose vocabulary is read-only", () => {
    const deployment = {
      ...issueRow,
      kind: GenericArtifactKind.Deployment,
    };
    render(
      <EditableStatusTableCell artifact={deployment} onChange={vi.fn()} />
    );

    expect(
      screen.queryByRole("button", { name: EDIT_STATUS_PATTERN })
    ).toBeNull();
  });
});

describe("EditableTagsTableCell", () => {
  const optionLabels = ["Design", "Platform", "UX"];

  function renderTags(tags: readonly string[], options = optionLabels) {
    const onChange = vi.fn();
    render(
      <EditableTagsTableCell
        onChange={onChange}
        optionLabels={options}
        tags={tags}
      />
    );
    return { onChange };
  }

  function openTags() {
    fireEvent.click(screen.getByRole("button", { name: EDIT_TAGS_PATTERN }));
    return screen.getByRole("textbox", { name: SEARCH_TAGS_LABEL });
  }

  function search(text: string) {
    const input = openedSearch();
    fireEvent.change(input, { target: { value: text } });
    return input;
  }

  function openedSearch() {
    return screen.getByRole("textbox", { name: SEARCH_TAGS_LABEL });
  }

  it("labels an empty tag list as none and shows the create placeholder", () => {
    renderTags([]);

    expect(
      screen.getByRole("button", { name: "Edit tags: none" })
    ).toBeTruthy();
    expect(openTags().getAttribute("placeholder")).toBe(
      "Search or create tag…"
    );
  });

  it("drops the placeholder once a tag exists", () => {
    renderTags(["UX"]);

    expect(openTags().getAttribute("placeholder")).toBe("");
  });

  it("adds an unselected option and removes a selected one by clicking it", () => {
    const { onChange } = renderTags(["UX"]);
    openTags();

    fireEvent.click(screen.getByRole("button", { name: "Design" }));
    expect(onChange).toHaveBeenLastCalledWith(["UX", "Design"]);

    const uxOptions = screen.getAllByRole("button", { name: "UX" });
    fireEvent.click(uxOptions.at(-1)!);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("removes a tag from its chip", () => {
    const { onChange } = renderTags(["Design", "UX"]);
    openTags();

    fireEvent.click(screen.getByRole("button", { name: "Remove Design" }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["UX"]);
  });

  it("filters options by a case-insensitive substring of the query", () => {
    renderTags([]);
    openTags();

    search("PLAT");

    expect(screen.queryByRole("button", { name: "Design" })).toBeNull();
    expect(screen.getByRole("button", { name: "Platform" })).toBeTruthy();
  });

  it("selects the first match on submit and clears the query", () => {
    const { onChange } = renderTags([]);
    openTags();

    const input = search("e");
    fireEvent.submit(input);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Design"]);
    expect(openedSearch()).toHaveProperty("value", "");
  });

  it("does not duplicate a tag when the first match is already selected", () => {
    const { onChange } = renderTags(["UX"]);
    openTags();

    fireEvent.submit(search("ux"));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["UX"]);
  });

  it("creates a trimmed new tag on submit when nothing matches", () => {
    const { onChange } = renderTags(["UX"]);
    openTags();

    fireEvent.submit(search("  Fresh idea  "));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["UX", "Fresh idea"]);
    expect(openedSearch()).toHaveProperty("value", "");
  });

  it("offers a create button for an unmatched query and uses it", () => {
    const { onChange } = renderTags([]);
    openTags();

    search("Brand new");
    fireEvent.click(screen.getByRole("button", { name: CREATE_TAG_PATTERN }));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Brand new"]);
  });

  it("offers no create button when the query exactly matches an option", () => {
    renderTags([]);
    openTags();

    search("design");

    expect(
      screen.queryByRole("button", { name: CREATE_TAG_PATTERN })
    ).toBeNull();
  });

  it("does not duplicate an existing tag that is missing from the options", () => {
    const { onChange } = renderTags(["Legacy"]);
    openTags();

    fireEvent.submit(search("Legacy"));

    expect(onChange).toHaveBeenCalledExactlyOnceWith(["Legacy"]);
  });

  it("creates nothing from a blank query when there are no options", () => {
    const { onChange } = renderTags([], []);
    openTags();

    fireEvent.submit(search("   "));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears the query when the popover closes", () => {
    renderTags([]);
    openTags();
    search("draft");

    fireEvent.keyDown(openedSearch(), { key: "Escape" });
    openTags();

    expect(openedSearch()).toHaveProperty("value", "");
  });
});

describe("EditableTextTableCell", () => {
  const LABEL = "Edit summary";

  function renderText(value: string) {
    const onChange = vi.fn();
    render(
      <EditableTextTableCell
        ariaLabel={LABEL}
        onChange={onChange}
        value={value}
      />
    );
    return { onChange };
  }

  function startEditing() {
    fireEvent.click(screen.getByRole("button", { name: LABEL }));
    return screen.getByRole("textbox", { name: LABEL });
  }

  it("shows the value when one exists", () => {
    renderText("Prototype parity");

    expect(screen.getByText("Prototype parity")).toBeTruthy();
    expect(screen.queryByText("Add")).toBeNull();
  });

  it("shows an Add affordance when empty", () => {
    renderText("");

    expect(screen.getByText("Add")).toBeTruthy();
  });

  it("saves the trimmed draft on Enter", () => {
    const { onChange } = renderText("old");
    const input = startEditing();

    fireEvent.change(input, { target: { value: "  new value " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledExactlyOnceWith("new value");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("saves on blur", () => {
    const { onChange } = renderText("old");
    const input = startEditing();

    fireEvent.change(input, { target: { value: "blurred" } });
    fireEvent.blur(input);

    expect(onChange).toHaveBeenCalledExactlyOnceWith("blurred");
  });

  it("discards the draft on Escape", () => {
    const { onChange } = renderText("old");
    const input = startEditing();

    fireEvent.change(input, { target: { value: "discarded" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onChange).not.toHaveBeenCalled();
    expect(startEditing()).toHaveProperty("value", "old");
  });

  it("saves an empty string when the draft is cleared", () => {
    const { onChange } = renderText("old");
    const input = startEditing();

    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onChange).toHaveBeenCalledExactlyOnceWith("");
  });

  it("ignores other keys while editing", () => {
    const { onChange } = renderText("old");
    const input = startEditing();

    fireEvent.keyDown(input, { key: "a" });

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: LABEL })).toBe(input);
  });

  it("focuses the input when editing starts", () => {
    renderText("old");
    const input = startEditing();

    expect(document.activeElement).toBe(input);
  });
});
