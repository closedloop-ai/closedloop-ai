import { describe, expect, it } from "vitest";
import {
  type ArtifactCreationSchema,
  type CreationChoiceField,
  CreationFieldPlacement,
  creationChoiceLabel,
  creationOptionsFromLabels,
  missingRequiredCreationFields,
  nextChoiceValue,
} from "../artifact-creation-schema";

const choice = (
  overrides: Partial<CreationChoiceField> = {}
): CreationChoiceField => ({
  id: "team",
  kind: "choice",
  label: "Team",
  options: creationOptionsFromLabels(["Product", "Platform", "Design"]),
  placement: CreationFieldPlacement.Header,
  searchLabel: "Set team…",
  ...overrides,
});

describe("nextChoiceValue", () => {
  it("takes the picked option in a single-value field", () => {
    expect(nextChoiceValue(choice(), "Product", "Platform")).toBe("Platform");
  });

  it("keeps the checked option when a non-clearable field picks it again", () => {
    expect(nextChoiceValue(choice(), "Product", "Product")).toBe("Product");
  });

  it("clears a clearable field when its checked option is picked again", () => {
    expect(
      nextChoiceValue(choice({ clearable: true }), "Product", "Product")
    ).toBeNull();
  });

  it("toggles options in a multi-value field, in pick order", () => {
    const field = choice({ multiple: true });
    expect(nextChoiceValue(field, ["Design"], "Product")).toEqual([
      "Design",
      "Product",
    ]);
    expect(nextChoiceValue(field, ["Design", "Product"], "Design")).toEqual([
      "Product",
    ]);
  });
});

describe("creationChoiceLabel", () => {
  it("reads the empty label, else the field label, while empty", () => {
    expect(creationChoiceLabel(choice(), null)).toBe("Team");
    expect(
      creationChoiceLabel(choice({ emptyLabel: "Unassigned" }), undefined)
    ).toBe("Unassigned");
  });

  it("reads the selected option's label, not its stored value", () => {
    const field = choice({
      options: [{ label: "Product", value: "team-product" }],
    });
    expect(creationChoiceLabel(field, "team-product")).toBe("Product");
  });

  it("counts a multi-value selection unless the field formats it", () => {
    const field = choice({ multiple: true });
    expect(creationChoiceLabel(field, ["Design", "Product"])).toBe("Team: 2");
    expect(
      creationChoiceLabel(
        {
          ...field,
          formatSelection: (selected) =>
            selected.map((option) => option.label).join(", "),
        },
        ["Design", "Product"]
      )
    ).toBe("Design, Product");
  });
});

describe("missingRequiredCreationFields", () => {
  const schema: ArtifactCreationSchema = {
    description: "Create an issue.",
    fields: [
      choice({ id: "project", required: true }),
      choice({ id: "team" }),
      {
        id: "status",
        isFilled: false,
        kind: "custom",
        label: "Status",
        placement: CreationFieldPlacement.Property,
        render: () => null,
        required: true,
      },
    ],
    noun: "issue",
  };

  it("lists each required field still empty, in schema order", () => {
    expect(
      missingRequiredCreationFields(schema, { team: "Product" }).map(
        (field) => field.id
      )
    ).toEqual(["project", "status"]);
  });

  it("treats a blank string and an empty list as empty", () => {
    expect(
      missingRequiredCreationFields(
        { ...schema, fields: [choice({ id: "project", required: true })] },
        { project: "  " }
      )
    ).toHaveLength(1);
    expect(
      missingRequiredCreationFields(
        {
          ...schema,
          fields: [choice({ id: "tags", multiple: true, required: true })],
        },
        { tags: [] }
      )
    ).toHaveLength(1);
  });
});
