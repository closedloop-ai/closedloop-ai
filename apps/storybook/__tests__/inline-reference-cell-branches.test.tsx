import type { InlineReferenceOption } from "@repo/design-system/components/ui/inline-reference-cell";
import { composeStory } from "@storybook/react";
import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "storybook/test";
import { describe, expect, it } from "vitest";
import inlineReferenceMeta, {
  Default as defaultStory,
} from "../stories/inline-reference-cell.stories";

const UNKNOWN_VALUE = "t-missing";
const UNDESCRIBED_OPTION: InlineReferenceOption = {
  value: "t-9",
  label: "ISS-9",
};
const UNDEFINED_TEXT = "undefined";

function searchLabel(): string {
  return inlineReferenceMeta.args.search.label;
}

describe("Inline Reference Cell story fallbacks", () => {
  it("labels and tooltips a value with no matching target by its raw value", () => {
    const Story = composeStory(defaultStory, inlineReferenceMeta);
    const { container } = render(<Story values={[UNKNOWN_VALUE]} />);
    expect(
      screen.getByRole("button", {
        name: `Edit ${inlineReferenceMeta.args.label}, currently ${UNKNOWN_VALUE}`,
      })
    ).toBeInTheDocument();
    expect(
      container.querySelector(`[title="${UNKNOWN_VALUE}"]`)
    ).not.toBeNull();
  });

  it("shows the host status instead of options when nothing matches the query", async () => {
    const Story = composeStory(defaultStory, inlineReferenceMeta);
    render(<Story options={[UNDESCRIBED_OPTION]} values={[]} />);
    await userEvent.click(screen.getByRole("button"));
    expect(
      await screen.findByRole("option", { name: UNDESCRIBED_OPTION.label })
    ).toBeInTheDocument();

    await userEvent.type(
      screen.getByRole("combobox", { name: searchLabel() }),
      UNDEFINED_TEXT
    );
    await waitFor(() =>
      expect(screen.queryAllByRole("option")).toHaveLength(0)
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
  });
});
