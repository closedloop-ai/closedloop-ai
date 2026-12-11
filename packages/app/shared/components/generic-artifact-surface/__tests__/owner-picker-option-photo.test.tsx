// @vitest-environment jsdom

import type { TablePerson } from "@repo/design-system/components/ui/table-cell-primitives";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditableOwnerTableCell } from "../editable-cells";
import { openRadixMenu } from "../preview/components/__tests__/support/radix-menu";

vi.mock("@repo/design-system/components/ui/avatar", async (importOriginal) => {
  const { avatarImageMockModule } = await import(
    "@repo/app/test/mocks/avatar-image"
  );
  return avatarImageMockModule(importOriginal);
});

const OWNER_PHOTO = "https://img.example.test/sam.png";

describe("Owner picker option rows render photos (ISS-12341)", () => {
  it("draws the photo an option carries", () => {
    openPicker([withPhoto, withoutPhoto]);

    expect(photoInOption(withPhoto.name)).toBe(OWNER_PHOTO);
  });

  it("draws no photo for an option that carries none", () => {
    openPicker([withPhoto, withoutPhoto]);

    expect(photoInOption(withoutPhoto.name)).toBeNull();
  });
});

const withPhoto: TablePerson = {
  avatarUrl: OWNER_PHOTO,
  initials: "SC",
  name: "Sam Chen",
};
const withoutPhoto: TablePerson = { initials: "AE", name: "Ottilie Eastwick" };

function openPicker(options: readonly TablePerson[]) {
  render(
    <EditableOwnerTableCell
      onChange={() => undefined}
      options={options}
      owner={null}
    />
  );
  openRadixMenu(
    screen.getByRole("button", { name: "Edit owner, currently empty" })
  );
}

function photoInOption(name: string): string | null {
  const option = screen
    .getAllByRole("menuitemradio")
    .find((row) => within(row).queryByText(name) !== null);
  if (!option) {
    throw new Error(`Expected an option row for ${name}`);
  }
  return option.querySelector("img")?.getAttribute("src") ?? null;
}
