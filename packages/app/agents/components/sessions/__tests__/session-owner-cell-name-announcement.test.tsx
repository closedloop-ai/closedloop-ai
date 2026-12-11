import { avatarImageMockModule } from "@repo/app/test/mocks/avatar-image";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/design-system/components/ui/avatar", (importOriginal) =>
  avatarImageMockModule(importOriginal)
);

import { SESSIONS_OWNER_COLUMN_ID } from "../../../lib/sessions-table-columns";
import { renderSessionCell } from "../session-cell-renderers";
import { createSessionTableRowFixture } from "../session-list-fixtures";

const OWNER_NAME = "Dana Reed";
const OWNER_AVATAR_URL = "https://example.test/dana.png";

function renderOwnerCell(avatarUrl: string | null) {
  const row = createSessionTableRowFixture({
    user: { id: "user-dana", name: OWNER_NAME, avatarUrl },
  });
  return render(renderSessionCell(SESSIONS_OWNER_COLUMN_ID, row));
}

describe("Sessions Owner cell name announcement (ISS-7441)", () => {
  it("renders the photo, keeps it out of the accessibility tree, and names the owner once", () => {
    const { container } = renderOwnerCell(OWNER_AVATAR_URL);

    const photo = container.querySelector("img");
    expect(photo).not.toBeNull();
    expect(photo).toHaveAttribute("src", OWNER_AVATAR_URL);

    expect(screen.queryAllByRole("img")).toHaveLength(0);

    expect(screen.getAllByText(OWNER_NAME, { exact: true })).toHaveLength(1);
  });

  it("still names a photo-less owner once, with no image involved", () => {
    const { container } = renderOwnerCell(null);

    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText(OWNER_NAME, { exact: true })).toHaveLength(1);
  });
});
