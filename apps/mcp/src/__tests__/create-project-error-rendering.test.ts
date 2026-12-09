import { ProjectErrorCode } from "@repo/api/src/types/project.js";
import { describe, expect, it, vi } from "vitest";
import type { ApiClient } from "../api-client.js";
import { McpApiError } from "../api-error.js";
import { registerCreateProject } from "../tools/create-project.js";
import { createToolHarness } from "./fixtures/tool-harness.js";

const PLATFORM_UUID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const GROWTH_UUID = "2b1f0f4e-5b2c-4fb7-a3d2-4c3f5c2c6a8b";

const TEAM_MESSAGE = `At least one team is required. Teams in this organization: Platform (${PLATFORM_UUID}), Growth (${GROWTH_UUID}).`;

describe("create-project error rendering", () => {
  it("surfaces team names and ids from the error message in the tool response text", async () => {
    const post = vi.fn().mockRejectedValueOnce(
      new McpApiError(TEAM_MESSAGE, {
        code: ProjectErrorCode.ProjectTeamRequired,
      })
    );
    const handler = createToolHarness(registerCreateProject, {
      post,
    } as unknown as ApiClient);

    const result = await handler({ name: "My Project" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Platform");
    expect(result.content[0].text).toContain(PLATFORM_UUID);
    expect(result.content[0].text).toContain("Growth");
    expect(result.content[0].text).toContain(GROWTH_UUID);
  });

  it("does not leak details fields into the tool response text (FEA-2550 sanitizer preserved)", async () => {
    const post = vi.fn().mockRejectedValueOnce(
      new McpApiError(TEAM_MESSAGE, {
        code: ProjectErrorCode.ProjectTeamRequired,
        details: {
          teams: [{ id: PLATFORM_UUID, name: "Platform" }],
          internalPath: "/srv/secret",
        },
      })
    );
    const handler = createToolHarness(registerCreateProject, {
      post,
    } as unknown as ApiClient);

    const result = await handler({ name: "My Project" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(PLATFORM_UUID);
    expect(result.content[0].text).not.toContain("internalPath");
  });

  it("forwards a long roster whole, including the last team, for an org over 25 teams", async () => {
    const teams = Array.from({ length: 30 }, (_, i) => ({
      id: `7c9e6679-7425-40de-944b-${String(i).padStart(12, "0")}`,
      name: `Team ${i}`,
    }));
    const message = `At least one team is required. Teams in this organization: ${teams
      .map((team) => `${team.name} (${team.id})`)
      .join(", ")}.`;
    const post = vi.fn().mockRejectedValueOnce(
      new McpApiError(message, {
        code: ProjectErrorCode.ProjectTeamRequired,
      })
    );
    const handler = createToolHarness(registerCreateProject, {
      post,
    } as unknown as ApiClient);

    const result = await handler({ name: "My Project" });

    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    for (const team of teams) {
      expect(text).toContain(team.id);
    }
    expect(text).toContain(teams.at(-1)?.id);
  });
});
