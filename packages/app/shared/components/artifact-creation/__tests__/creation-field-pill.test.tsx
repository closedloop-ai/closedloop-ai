import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  type CreationChoiceField,
  CreationFieldPlacement,
} from "../artifact-creation-schema";
import { CreationFieldPill } from "../creation-field-pill";

const PROJECT_FIELD: CreationChoiceField = {
  id: "project",
  kind: "choice",
  label: "Project",
  options: [
    { label: "Alpha", value: "project-alpha" },
    { label: "10/26-30", value: "project-1026" },
  ],
  placement: CreationFieldPlacement.Header,
  searchLabel: "Set project…",
};
const PRIORITY_FIELD: CreationChoiceField = {
  id: "priority",
  kind: "choice",
  label: "Priority",
  numberShortcuts: true,
  options: [
    { label: "Urgent", value: "URGENT" },
    { label: "High", value: "HIGH" },
    { label: "Medium", value: "MEDIUM" },
  ],
  placement: CreationFieldPlacement.Property,
  searchLabel: "Set priority…",
};
const DATED_PROJECT = /10\/26-30/;
const DIGIT = /\d/;
const ALPHA = /Alpha/;

describe("CreationFieldPill search", () => {
  it("finds a project named with digits by typing its name, and no digit picks an option", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <CreationFieldPill
        field={PROJECT_FIELD}
        onChange={onChange}
        value={null}
      />
    );
    await user.click(screen.getByRole("button", { name: "Set project…" }));
    await user.keyboard("10/26");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).toHaveValue("10/26");
    expect(
      screen.getByRole("option", { name: DATED_PROJECT })
    ).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: ALPHA })).toBeNull();
    await user.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith("project-1026");
  });

  it("shows no number badges on an entity picker", async () => {
    const user = userEvent.setup();
    render(
      <CreationFieldPill
        field={PROJECT_FIELD}
        onChange={vi.fn()}
        value={null}
      />
    );
    await user.click(screen.getByRole("button", { name: "Set project…" }));
    expect(screen.getByRole("option", { name: ALPHA }).textContent).not.toMatch(
      DIGIT
    );
  });

  it("numbers a short fixed list and picks by digit while the search is empty", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <CreationFieldPill
        field={PRIORITY_FIELD}
        onChange={onChange}
        value={null}
      />
    );
    await user.click(screen.getByRole("button", { name: "Set priority…" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent)
    ).toEqual(["1Urgent", "2High", "3Medium"]);
    await user.keyboard("2");
    expect(onChange).toHaveBeenCalledWith("HIGH");
    expect(screen.getByRole("combobox")).toHaveValue("");
  });
});
