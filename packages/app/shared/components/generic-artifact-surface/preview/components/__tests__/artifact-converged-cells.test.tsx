// @vitest-environment jsdom

import { TAG_COLOR_PALETTE } from "@repo/app/shared/components/tag-color-picker";
import type { TableCustomFieldDefinition as CustomFieldDefinition } from "@repo/design-system/components/ui/table-add-field-dialog";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { genericArtifacts } from "../../fixtures";
import { CustomFieldCell } from "../artifact-custom-field-cell";
import { EditableTagsCell } from "../artifact-list-custom-cells";
import {
  INITIAL_TAG_DEFINITIONS,
  TagEditorContext,
} from "../artifact-list-model";

const ARTIFACT = genericArtifacts[0];

const EMPTY_STATE_ARTIFACT = genericArtifacts.find(
  (artifact) => Number(artifact.id.split("-").at(-1)) % 3 === 0
);

const DATE_FIELD = {
  id: "target",
  label: "Target date",
  type: "Date",
} as const;
const TEXT_FIELD = { id: "notes", label: "Notes", type: "Text" } as const;
const TIME_FIELD = { id: "slot", label: "Slot", type: "Time" } as const;
const SINGLE_SELECT_FIELD: CustomFieldDefinition = {
  id: "team",
  label: "Team",
  optionColors: [],
  options: ["Infra", "UX"],
  type: "Single-select",
};
const MULTI_SELECT_FIELD: CustomFieldDefinition = {
  id: "areas",
  label: "Areas",
  optionColors: [],
  options: ["Infra", "UX"],
  type: "Multi-select",
};

const EDIT_TARGET_DATE = /Edit Target date/i;
const NOTES_LABEL = /Notes/i;
const EDIT_SLOT = /Edit Slot/i;
const EDIT_TAGS_LABEL = /Edit tags, currently Design, Platform/;
const NAMES_A_FIELD = /^(Edit|Set) (Team|Areas)\b/;
const NAMES_NO_FIELD = /^(Edit|Set) values?\b/;
const BG_HUE_UTILITY = /^bg-[a-z]+-\d+/;

describe("converged custom-field cells", () => {
  it("edits a date through the design-system popover, not a native date input", () => {
    const { container } = render(
      <CustomFieldCell
        artifact={ARTIFACT}
        field={DATE_FIELD}
        referenceArtifacts={genericArtifacts}
      />
    );

    const trigger = screen.getByRole("button", { name: EDIT_TARGET_DATE });
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(container.querySelector('input[type="date"]')).toBeNull();
  });

  it("renders no value as the shared empty sentinel, inside a named control", () => {
    expect(EMPTY_STATE_ARTIFACT).toBeDefined();
    const { container } = render(
      <CustomFieldCell
        artifact={EMPTY_STATE_ARTIFACT as (typeof genericArtifacts)[number]}
        field={TEXT_FIELD}
        referenceArtifacts={genericArtifacts}
      />
    );

    expect(container.querySelector('[data-slot="grid-empty-value"]')).not.toBe(
      null
    );
    expect(screen.getByRole("button", { name: NOTES_LABEL })).toBeTruthy();
  });

  it("keeps the empty-state affordance on Time, the one type the shared cell refuses", () => {
    const { container } = render(
      <CustomFieldCell
        artifact={EMPTY_STATE_ARTIFACT as (typeof genericArtifacts)[number]}
        field={TIME_FIELD}
        referenceArtifacts={genericArtifacts}
      />
    );

    expect(screen.getByRole("button", { name: EDIT_SLOT })).toBeTruthy();
    expect(container.querySelector('input[type="time"]')).toBeNull();
  });

  it.each([
    ["Single-select", SINGLE_SELECT_FIELD],
    ["Multi-select", MULTI_SELECT_FIELD],
  ])('names the %s trigger for the field, not for "value"', (_type, field) => {
    render(
      <CustomFieldCell
        artifact={ARTIFACT}
        field={field}
        referenceArtifacts={genericArtifacts}
      />
    );

    expect(screen.getByRole("button", { name: NAMES_A_FIELD })).toBeTruthy();
    expect(screen.queryByRole("button", { name: NAMES_NO_FIELD })).toBe(null);
  });
});

describe("converged tag cell", () => {
  it("renders applied tags with colours drawn only from the canonical palette", () => {
    const { container } = render(
      <TagEditorContext.Provider
        value={{
          createTag: () => undefined,
          definitions: INITIAL_TAG_DEFINITIONS,
          setTagColor: () => undefined,
        }}
      >
        <EditableTagsCell initialTags={["Design", "Platform"]} />
      </TagEditorContext.Provider>
    );

    expect(screen.getByRole("button", { name: EDIT_TAGS_LABEL })).toBeTruthy();

    const canonicalHues = new Set(
      TAG_COLOR_PALETTE.map((swatch) => swatch.name as string)
    );
    const hues = [...container.querySelectorAll("*")]
      .flatMap((element) => [...element.classList])
      .filter((name) => BG_HUE_UTILITY.test(name))
      .map((name) => name.split("-")[1] as string);

    expect(hues.filter((hue) => !canonicalHues.has(hue))).toEqual([]);
    expect(new Set(hues).size).toBeGreaterThan(1);
  });
});
