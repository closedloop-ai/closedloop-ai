import { Priority } from "@repo/api/src/types/common";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { ArtifactPriorityMenu } from "../artifact-field-menus";

afterEach(() => {
  vi.clearAllMocks();
});

async function openMenu(
  onSelect: (priority: Priority | null) => void,
  allowUnset: boolean
) {
  render(
    <ArtifactPriorityMenu
      allowUnset={allowUnset}
      onSelect={onSelect}
      trigger={<button type="button">Open priority</button>}
    />
  );
  await userEvent.click(screen.getByRole("button", { name: "Open priority" }));
}

describe("ArtifactPriorityMenu — unset item", () => {
  test("offers it, and selecting it clears the priority", async () => {
    const onSelect = vi.fn();

    await openMenu(onSelect, true);
    await userEvent.click(
      await screen.findByRole("menuitem", { name: NO_PRIORITY_LABEL })
    );

    expect(onSelect).toHaveBeenCalledWith(null);
  });

  test("does not offer it for a row that cannot hold an unset priority", async () => {
    await openMenu(vi.fn(), false);

    expect(
      screen.queryByRole("menuitem", { name: NO_PRIORITY_LABEL })
    ).toBeNull();
    expect(
      await screen.findByRole("menuitem", { name: "Urgent" })
    ).toBeInTheDocument();
  });

  test("still sets a real priority", async () => {
    const onSelect = vi.fn();

    await openMenu(onSelect, true);
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "High" })
    );

    expect(onSelect).toHaveBeenCalledWith(Priority.High);
  });
});
