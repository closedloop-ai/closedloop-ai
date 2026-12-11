import type { ProjectArtifactPlacementStateResponse } from "@repo/api/src/types/project-artifact-placement";
import {
  cachedArtifactPlacementVersion,
  type PlacementStateReader,
  readArtifactPlacementCapability,
  refreshArtifactPlacementState,
} from "@repo/app/projects/hooks/use-artifact-placement";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const PLACEMENT_PATH = `/projects/${PROJECT_ID}/artifacts/placement`;

function stateReader() {
  return vi.fn<PlacementStateReader>();
}

function state(
  canPlaceArtifacts: boolean
): ProjectArtifactPlacementStateResponse {
  return { canPlaceArtifacts, projectId: PROJECT_ID, projectVersion: "v1" };
}

describe("ISS-13479 lazy placement permission", () => {
  it("is false until the first read lands, then true and cached for the project", async () => {
    const queryClient = new QueryClient();
    const get = stateReader().mockResolvedValue(state(true));

    expect(readArtifactPlacementCapability(queryClient, get, PROJECT_ID)).toBe(
      false
    );
    await vi.waitFor(() =>
      expect(
        readArtifactPlacementCapability(queryClient, get, PROJECT_ID)
      ).toBe(true)
    );

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(PLACEMENT_PATH);
  });

  it("stays false when the project does not grant placement", async () => {
    const queryClient = new QueryClient();
    const get = stateReader().mockResolvedValue(state(false));

    readArtifactPlacementCapability(queryClient, get, PROJECT_ID);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));

    expect(readArtifactPlacementCapability(queryClient, get, PROJECT_ID)).toBe(
      false
    );
  });

  it("stays false after a failed read and reads again on the next press", async () => {
    const queryClient = new QueryClient();
    const get = stateReader()
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue(state(true));

    readArtifactPlacementCapability(queryClient, get, PROJECT_ID);
    await vi.waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(queryClient.isFetching()).toBe(0));

    expect(readArtifactPlacementCapability(queryClient, get, PROJECT_ID)).toBe(
      false
    );
    expect(get).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(
        readArtifactPlacementCapability(queryClient, get, PROJECT_ID)
      ).toBe(true)
    );
  });
});

describe("ISS-13164 cached placement version", () => {
  it("is absent until the placement read lands, then that read's version", async () => {
    const queryClient = new QueryClient();
    const get = stateReader().mockResolvedValue(state(true));

    expect(cachedArtifactPlacementVersion(queryClient, PROJECT_ID)).toBe(
      undefined
    );
    readArtifactPlacementCapability(queryClient, get, PROJECT_ID);
    await vi.waitFor(() =>
      expect(cachedArtifactPlacementVersion(queryClient, PROJECT_ID)).toBe("v1")
    );
  });
});

describe("ISS-13164 placement state refresh", () => {
  it("replaces the cached version with the one the next read returns", async () => {
    const queryClient = new QueryClient();
    const get = stateReader()
      .mockResolvedValueOnce(state(true))
      .mockResolvedValue({ ...state(true), projectVersion: "v2" });

    readArtifactPlacementCapability(queryClient, get, PROJECT_ID);
    await vi.waitFor(() =>
      expect(cachedArtifactPlacementVersion(queryClient, PROJECT_ID)).toBe("v1")
    );
    refreshArtifactPlacementState(queryClient, get, PROJECT_ID);
    await vi.waitFor(() =>
      expect(cachedArtifactPlacementVersion(queryClient, PROJECT_ID)).toBe("v2")
    );
  });
});
