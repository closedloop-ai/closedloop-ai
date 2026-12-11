import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BranchRow } from "../../lib/branch-row";
import { BRANCH_SAMPLE_ROWS } from "../../lib/branch-sample-data";
import { renderApprovedBranchCell } from "../approved-branches-grid-adapter";

const REPOSITORY_LABELS: ReadonlyMap<string, string> = new Map();
const OWNER_AVATAR_URL = "data:image/svg+xml,%3Csvg/%3E";

class InstantlyDecodedImage {
  complete = true;
  naturalWidth = 1;
  src = "";
  addEventListener(): void {
    return;
  }
  removeEventListener(): void {
    return;
  }
}

const previousImage = globalThis.Image;

function stubInstantlyDecodedImage(): void {
  Object.defineProperty(globalThis, "Image", {
    configurable: true,
    value: InstantlyDecodedImage,
    writable: true,
  });
}

afterEach(() => {
  Object.defineProperty(globalThis, "Image", {
    configurable: true,
    value: previousImage,
    writable: true,
  });
});

function collaboratorRow(avatarUrl: string | undefined): BranchRow {
  const base = BRANCH_SAMPLE_ROWS[0];
  if (!base) {
    throw new Error("BRANCH_SAMPLE_ROWS is empty");
  }
  return {
    ...base,
    collaborators: [{ avatarUrl, key: "avery", name: "Avery Carter" }],
  };
}

function CollaboratorsCell({ avatarUrl }: { avatarUrl?: string }) {
  return renderApprovedBranchCell(
    "collaborators",
    collaboratorRow(avatarUrl),
    REPOSITORY_LABELS,
    undefined,
    true
  );
}

describe("approved branches grid collaborator avatar", () => {
  it("falls back to initials when a loaded collaborator avatar disappears on rerender", () => {
    stubInstantlyDecodedImage();

    const { rerender } = render(
      <CollaboratorsCell avatarUrl="data:image/svg+xml,%3Csvg/%3E" />
    );

    expect(screen.queryByText("A")).not.toBeInTheDocument();

    rerender(<CollaboratorsCell />);

    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("shows initials for a collaborator who never had a picture", () => {
    render(<CollaboratorsCell />);

    expect(screen.getByText("A")).toBeInTheDocument();
  });
});

describe("approved branches grid owner avatar", () => {
  it("renders the available photo instead of Owner initials", () => {
    stubInstantlyDecodedImage();
    const base = BRANCH_SAMPLE_ROWS[0];
    if (!base) {
      throw new Error("BRANCH_SAMPLE_ROWS is empty");
    }
    const row = {
      ...base,
      owner: "Avery Carter",
      ownerAvatarUrl: OWNER_AVATAR_URL,
    };

    render(
      renderApprovedBranchCell("owner", row, REPOSITORY_LABELS, undefined, true)
    );

    expect(screen.getByText("Avery Carter")).toBeInTheDocument();
    expect(
      document.querySelector('img[data-slot="avatar-image"]')
    ).toHaveAttribute("src", OWNER_AVATAR_URL);
    expect(screen.queryByText("A")).not.toBeInTheDocument();
  });
});
