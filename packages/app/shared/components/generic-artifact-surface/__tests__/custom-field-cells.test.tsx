// @vitest-environment jsdom

import {
  type TableCustomFieldDefinition,
  TableCustomFieldType,
} from "@repo/design-system/components/ui/table-add-field-dialog";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CustomFieldCell,
  initialCustomFieldValue,
} from "../custom-field-cells";
import { type ArtifactRow, initialArtifactRows } from "../fixtures";

afterEach(cleanup);

const BASE_ROW: ArtifactRow = initialArtifactRows[0];
const FIELD_ID = "f1";
const JORDAN_LEE = /Jordan Lee/;
const OPTION_CLASS_SUCCESS = "text-success";
const OPTION_CLASS_WARNING = "text-warning";
const OPTION_CLASS_PRIMARY = "text-primary";

function definition(
  type: TableCustomFieldDefinition["type"],
  overrides: Partial<TableCustomFieldDefinition> = {}
): TableCustomFieldDefinition {
  return { id: FIELD_ID, label: "Notes", type, ...overrides };
}

function rowWith(value: ArtifactRow["customValues"][string]): ArtifactRow {
  return { ...BASE_ROW, customValues: { other: "keep", [FIELD_ID]: value } };
}

function renderCell(
  field: TableCustomFieldDefinition,
  artifact: ArtifactRow = BASE_ROW
) {
  const onArtifactChange = vi.fn();
  render(
    <CustomFieldCell
      artifact={artifact}
      field={field}
      onArtifactChange={onArtifactChange}
    />
  );
  return onArtifactChange;
}

function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
}

function scalarLabel(label = "Notes") {
  return `Edit ${label} for ${BASE_ROW.slug}`;
}

describe("CustomFieldCell scalar fields", () => {
  it("commits a typed text value on Enter, keeping the row's other custom values", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Text),
      rowWith("old")
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    const input = screen.getByRole("textbox", { name: scalarLabel() });
    expect(input).toHaveValue("old");
    fireEvent.change(input, { target: { value: "new" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onArtifactChange).toHaveBeenCalledTimes(1);
    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: "new" },
    });
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("commits on blur", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Text),
      rowWith(null)
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    const input = screen.getByRole("textbox", { name: scalarLabel() });
    fireEvent.change(input, { target: { value: "blurred" } });
    fireEvent.blur(input);

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: "blurred" },
    });
  });

  it("discards the draft on Escape and restores it on the next edit", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Text),
      rowWith("old")
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "discarded" },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });

    expect(onArtifactChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("old");
  });

  it("ignores keys other than Enter and Escape", () => {
    const onArtifactChange = renderCell(definition(TableCustomFieldType.Text));

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "a" });

    expect(onArtifactChange).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox")).toBeTruthy();
  });

  it("commits null when the draft is cleared", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Text),
      rowWith("old")
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: null },
    });
  });

  it("commits a number field as a number, not a string", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Number),
      rowWith(12)
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    const input = screen.getByLabelText(scalarLabel());
    expect((input as HTMLInputElement).type).toBe("number");
    expect(input).toHaveValue(12);
    fireEvent.change(input, { target: { value: "42.5" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: 42.5 },
    });
  });

  it("commits null for a number draft the number input sanitizes away", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Number),
      rowWith(5)
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));
    const input = screen.getByLabelText(scalarLabel());
    fireEvent.change(input, { target: { value: "1e999" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: null },
    });
  });

  it("opens a number cell holding 0 as '0', not empty", () => {
    renderCell(definition(TableCustomFieldType.Number), rowWith(0));

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));

    expect(
      (screen.getByLabelText(scalarLabel()) as HTMLInputElement).value
    ).toBe("0");
  });

  it("opens a number cell with no value as empty", () => {
    renderCell(definition(TableCustomFieldType.Number), rowWith(null));

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));

    expect(
      (screen.getByLabelText(scalarLabel()) as HTMLInputElement).value
    ).toBe("");
  });

  it("renders a date as a formatted label and edits it with a date input", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Date),
      rowWith("2026-08-13")
    );

    const trigger = screen.getByRole("button", { name: scalarLabel() });
    expect(trigger.textContent).toContain("Aug 13, 2026");
    fireEvent.click(trigger);
    const input = screen.getByLabelText(scalarLabel()) as HTMLInputElement;
    expect(input.type).toBe("date");
    fireEvent.change(input, { target: { value: "2026-09-01" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: "2026-09-01" },
    });
  });

  it("renders a date it cannot parse as the raw string", () => {
    renderCell(definition(TableCustomFieldType.Date), rowWith("not-a-date"));

    expect(
      screen.getByRole("button", { name: scalarLabel() }).textContent
    ).toContain("not-a-date");
  });

  it("renders a time value as written and edits it with a time input", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.Time),
      rowWith("02:14")
    );

    const trigger = screen.getByRole("button", { name: scalarLabel() });
    expect(trigger.textContent).toContain("02:14");
    fireEvent.click(trigger);
    const input = screen.getByLabelText(scalarLabel()) as HTMLInputElement;
    expect(input.type).toBe("time");
    fireEvent.change(input, { target: { value: "03:30" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: "03:30" },
    });
  });

  it("uses the first entry when a scalar field holds a list", () => {
    renderCell(
      definition(TableCustomFieldType.Text),
      rowWith(["first", "second"])
    );

    const text = screen.getByRole("button", {
      name: scalarLabel(),
    }).textContent;
    expect(text).toContain("first");
    expect(text).not.toContain("second");
  });

  it("re-syncs the draft when the stored value changes", () => {
    const onArtifactChange = vi.fn();
    const field = definition(TableCustomFieldType.Text);
    const { rerender } = render(
      <CustomFieldCell
        artifact={rowWith("one")}
        field={field}
        onArtifactChange={onArtifactChange}
      />
    );
    rerender(
      <CustomFieldCell
        artifact={rowWith("two")}
        field={field}
        onArtifactChange={onArtifactChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: scalarLabel() }));

    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("two");
  });
});

describe("CustomFieldCell choice fields", () => {
  const choiceField = (type: TableCustomFieldDefinition["type"]) =>
    definition(type, {
      options: ["Alpha", "Beta", "Gamma", "Delta"],
      optionColors: ["bg-success", "bg-warning", "bg-primary", "bg-other"],
    });

  it("labels an empty single-select trigger as empty", () => {
    renderCell(choiceField(TableCustomFieldType.SingleSelect), rowWith(null));

    expect(
      screen.getByRole("button", { name: "Edit Notes, currently empty" })
    ).toBeTruthy();
  });

  it("selects a single-select option as a plain string", () => {
    const onArtifactChange = renderCell(
      choiceField(TableCustomFieldType.SingleSelect),
      rowWith("Alpha")
    );

    const trigger = screen.getByRole("button", {
      name: "Edit Notes, currently Alpha",
    });
    openMenu(trigger);
    expect(
      screen
        .getByRole("menuitemradio", { name: "Alpha" })
        .getAttribute("aria-checked")
    ).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Beta" }));

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: "Beta" },
    });
  });

  it("takes the first entry of a list stored in a single-select", () => {
    renderCell(
      choiceField(TableCustomFieldType.SingleSelect),
      rowWith(["Gamma", "Delta"])
    );

    expect(
      screen.getByRole("button", { name: "Edit Notes, currently Gamma" })
    ).toBeTruthy();
  });

  it("maps option colors to classes and leaves unmapped colors unstyled", () => {
    const colorCases: [string, string | null][] = [
      ["Alpha", OPTION_CLASS_SUCCESS],
      ["Beta", OPTION_CLASS_WARNING],
      ["Gamma", OPTION_CLASS_PRIMARY],
      ["Delta", null],
    ];
    for (const [value, expectedClass] of colorCases) {
      const { unmount } = render(
        <CustomFieldCell
          artifact={rowWith(value)}
          field={choiceField(TableCustomFieldType.SingleSelect)}
          onArtifactChange={vi.fn()}
        />
      );
      const label = screen.getByText(value);
      const chip = label.closest("[class*='border-']") ?? label;
      const classes = `${label.className} ${chip.className}`;
      if (expectedClass) {
        expect(classes).toContain(expectedClass);
      } else {
        expect(classes).not.toContain(OPTION_CLASS_SUCCESS);
        expect(classes).not.toContain(OPTION_CLASS_WARNING);
        expect(classes).not.toContain(OPTION_CLASS_PRIMARY);
      }
      unmount();
    }
  });

  it("renders no color class when the field declares no options", () => {
    renderCell(
      definition(TableCustomFieldType.SingleSelect),
      rowWith("Orphan")
    );

    const classes = screen.getByText("Orphan").className;
    expect(classes).not.toContain(OPTION_CLASS_SUCCESS);
    expect(classes).not.toContain(OPTION_CLASS_WARNING);
  });

  it("lists the current multi-select values and toggles options on and off", () => {
    const onArtifactChange = renderCell(
      choiceField(TableCustomFieldType.MultiSelect),
      rowWith(["Alpha", "Beta"])
    );

    openMenu(
      screen.getByRole("button", { name: "Edit Notes, currently Alpha, Beta" })
    );
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "Alpha" })
        .getAttribute("aria-checked")
    ).toBe("true");
    expect(
      screen
        .getByRole("menuitemcheckbox", { name: "Gamma" })
        .getAttribute("aria-checked")
    ).toBe("false");

    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Gamma" }));
    expect(onArtifactChange).toHaveBeenLastCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: ["Alpha", "Beta", "Gamma"] },
    });

    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Alpha" }));
    expect(onArtifactChange).toHaveBeenLastCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: ["Beta"] },
    });
  });

  it("treats a scalar stored in a multi-select as a one-item list", () => {
    renderCell(choiceField(TableCustomFieldType.MultiSelect), rowWith(7));

    expect(
      screen.getByRole("button", { name: "Edit Notes, currently 7" })
    ).toBeTruthy();
  });

  it("opens a multi-select with no options as an empty menu", () => {
    renderCell(definition(TableCustomFieldType.MultiSelect), rowWith(null));

    openMenu(
      screen.getByRole("button", { name: "Edit Notes, currently empty" })
    );

    expect(screen.queryAllByRole("menuitemcheckbox")).toHaveLength(0);
    expect(
      screen.getByText("Notes", { selector: "[role='presentation'], div" })
    ).toBeTruthy();
  });
});

describe("CustomFieldCell people and reference fields", () => {
  it("shows the matching person and writes the picked person's name", () => {
    const onArtifactChange = renderCell(
      definition(TableCustomFieldType.People),
      rowWith("Sam Chen")
    );

    openMenu(
      screen.getByRole("button", { name: "Edit owner, currently Sam Chen" })
    );
    fireEvent.click(screen.getByRole("menuitemradio", { name: JORDAN_LEE }));

    expect(onArtifactChange).toHaveBeenCalledWith(BASE_ROW.id, {
      customValues: { other: "keep", [FIELD_ID]: "Jordan Lee" },
    });
  });

  it("shows empty when the stored name matches nobody", () => {
    renderCell(
      definition(TableCustomFieldType.People),
      rowWith("Nobody Known")
    );

    expect(
      screen.getByRole("button", { name: "Edit owner, currently empty" })
    ).toBeTruthy();
  });

  it("shows empty when the person field has no value", () => {
    renderCell(definition(TableCustomFieldType.People), rowWith(null));

    expect(
      screen.getByRole("button", { name: "Edit owner, currently empty" })
    ).toBeTruthy();
  });

  it("renders a Reference field through the reference editor for its first source", () => {
    renderCell(
      definition(TableCustomFieldType.Reference, { sources: ["Sessions"] }),
      rowWith("SES-7B91")
    );

    expect(
      screen.getByRole("button", { name: "Edit sessions reference" })
    ).toBeTruthy();
  });

  it("renders a Reference (multi) field through the reference editor", () => {
    renderCell(
      definition(TableCustomFieldType.ReferenceMulti, {
        sources: ["Branches"],
      }),
      rowWith(["BRN-grid-table-v2"])
    );

    expect(
      screen.getByRole("button", { name: "Edit branches reference" })
    ).toBeTruthy();
  });

  it("renders nothing for a field type it does not know", () => {
    const unknownType: string = "Mystery";
    const { container } = render(
      <CustomFieldCell
        artifact={BASE_ROW}
        field={definition(unknownType as TableCustomFieldDefinition["type"])}
        onArtifactChange={vi.fn()}
      />
    );

    expect(container.innerHTML).toBe("");
  });
});

describe("initialCustomFieldValue", () => {
  const artifactAt = (name: string): ArtifactRow => ({
    ...BASE_ROW,
    owner: { initials: "XX", name },
  });

  it("returns null for the third row whatever the type", () => {
    for (const type of Object.values(TableCustomFieldType)) {
      expect(
        initialCustomFieldValue(
          definition(type, { options: ["A", "B"] }),
          BASE_ROW,
          2
        )
      ).toBeNull();
    }
  });

  it("cycles single-select options by row and falls back to null", () => {
    const withOptions = definition(TableCustomFieldType.SingleSelect, {
      options: ["A", "B", "C"],
    });
    expect(initialCustomFieldValue(withOptions, BASE_ROW, 0)).toBe("A");
    expect(initialCustomFieldValue(withOptions, BASE_ROW, 1)).toBe("B");
    expect(initialCustomFieldValue(withOptions, BASE_ROW, 3)).toBe("A");
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.SingleSelect, { options: [] }),
        BASE_ROW,
        1
      )
    ).toBeNull();
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.SingleSelect),
        BASE_ROW,
        1
      )
    ).toBeNull();
  });

  it("seeds multi-select with the first two options, or an empty list", () => {
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.MultiSelect, {
          options: ["A", "B", "C"],
        }),
        BASE_ROW,
        0
      )
    ).toEqual(["A", "B"]);
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.MultiSelect),
        BASE_ROW,
        0
      )
    ).toEqual([]);
  });

  it("seeds date and time per row index", () => {
    const date = definition(TableCustomFieldType.Date);
    const time = definition(TableCustomFieldType.Time);
    expect(initialCustomFieldValue(date, BASE_ROW, 0)).toBe("2026-08-13");
    expect(initialCustomFieldValue(date, BASE_ROW, 1)).toBe("2026-08-09");
    expect(initialCustomFieldValue(time, BASE_ROW, 0)).toBe("02:14");
    expect(initialCustomFieldValue(time, BASE_ROW, 1)).toBe("00:48");
  });

  it("seeds people with the row owner's name", () => {
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.People),
        artifactAt("Sam Chen"),
        0
      )
    ).toBe("Sam Chen");
  });

  it("seeds a Reference with a list only when it sources Artifacts", () => {
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.Reference, { sources: ["Artifacts"] }),
        BASE_ROW,
        0
      )
    ).toEqual(["FEA-2481", "BRN-grid-table-v2", "SES-7B91"]);
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.Reference, { sources: ["Sessions"] }),
        BASE_ROW,
        0
      )
    ).toBe("FEA-2481");
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.Reference),
        BASE_ROW,
        0
      )
    ).toBe("FEA-2481");
  });

  it("seeds Reference (multi), Text and Number", () => {
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.ReferenceMulti),
        BASE_ROW,
        1
      )
    ).toEqual(["FEA-2481", "BRN-grid-table-v2", "SES-7B91"]);
    expect(
      initialCustomFieldValue(
        definition(TableCustomFieldType.Text),
        BASE_ROW,
        0
      )
    ).toBe("Custom text value");
    const number = definition(TableCustomFieldType.Number);
    expect(initialCustomFieldValue(number, BASE_ROW, 0)).toBe(184);
    expect(initialCustomFieldValue(number, BASE_ROW, 1)).toBe(221);
    expect(initialCustomFieldValue(number, BASE_ROW, 3)).toBe(295);
  });

  it("returns null for a type it does not know", () => {
    const unknownType: string = "Mystery";
    expect(
      initialCustomFieldValue(
        definition(unknownType as TableCustomFieldDefinition["type"]),
        BASE_ROW,
        0
      )
    ).toBeNull();
  });
});
