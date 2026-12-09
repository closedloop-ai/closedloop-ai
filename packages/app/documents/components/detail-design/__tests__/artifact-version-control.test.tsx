import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ARTIFACT_VERSION_BACK_TO_LATEST,
  ARTIFACT_VERSION_READ_ONLY_NOTE,
  ArtifactVersionControl,
} from "../artifact-version-control";

describe("ArtifactVersionControl (DI-06)", () => {
  it("shows only the dropdown on the latest version", () => {
    render(
      <ArtifactVersionControl
        currentVersion={5}
        latestVersion={5}
        onRestore={vi.fn()}
        onVersionChange={vi.fn()}
      />
    );
    expect(
      screen.getByRole("button", { name: "Select version" })
    ).toHaveTextContent("v5");
    expect(screen.queryByText(ARTIFACT_VERSION_READ_ONLY_NOTE)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Restore Version" })
    ).toBeNull();
  });

  it("marks an older version read-only, with Back to latest and Restore", async () => {
    const onRestore = vi.fn();
    const onVersionChange = vi.fn();
    render(
      <ArtifactVersionControl
        currentVersion={3}
        latestVersion={5}
        onRestore={onRestore}
        onVersionChange={onVersionChange}
      />
    );
    expect(
      screen.getByText(ARTIFACT_VERSION_READ_ONLY_NOTE)
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: ARTIFACT_VERSION_BACK_TO_LATEST })
    );
    expect(onVersionChange).toHaveBeenCalledWith(5);
    await userEvent.click(
      screen.getByRole("button", { name: "Restore Version" })
    );
    expect(onRestore).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
  });
});
