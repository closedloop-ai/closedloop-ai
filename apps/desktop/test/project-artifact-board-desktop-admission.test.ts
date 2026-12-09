import { describe, expect, it, vi } from "vitest";
import { createDesktopApi } from "../src/main/preload-common";

describe("CT-10 Project Artifact Board Desktop admission", () => {
  it("reads and moves through the shared cloud bridges, with no board-specific bridge", () => {
    const desktopApi = createDesktopApi({
      invoke: vi.fn(),
      send: vi.fn(),
    });

    expect(desktopApi).toHaveProperty("cloudApiFetch");
    expect(desktopApi).not.toHaveProperty("projectArtifactBoard");
    expect(desktopApi).not.toHaveProperty("getProjectArtifactBoardPage");
    expect(desktopApi).not.toHaveProperty("moveProjectArtifactSubtree");
  });
});
