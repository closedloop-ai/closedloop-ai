import { TeamRole } from "@repo/api/src/types/teams";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { teamsService } from "@/app/teams/service";
import { requireTeamRole } from "./require-team-role";

vi.mock("@/app/teams/service", () => ({
  teamsService: {
    existsInOrganization: vi.fn(),
    hasRole: vi.fn(),
  },
}));

const USER = { id: "user-1", organizationId: "org-1" };

describe("requireTeamRole", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("clears a caller who meets the role floor", async () => {
    vi.mocked(teamsService.existsInOrganization).mockResolvedValue(true);
    vi.mocked(teamsService.hasRole).mockResolvedValue(true);

    const result = await requireTeamRole("team-1", USER, TeamRole.Admin);

    expect(result).toBeNull();
    expect(teamsService.existsInOrganization).toHaveBeenCalledWith(
      "team-1",
      "org-1"
    );
    expect(teamsService.hasRole).toHaveBeenCalledWith({
      teamId: "team-1",
      organizationId: "org-1",
      userId: "user-1",
      requiredRole: TeamRole.Admin,
    });
    expect(teamsService.existsInOrganization).toHaveBeenCalledTimes(1);
  });

  it("answers 404 for a team the caller cannot see, WITHOUT consulting the role", async () => {
    vi.mocked(teamsService.existsInOrganization).mockResolvedValue(false);

    const response = await requireTeamRole("team-1", USER, TeamRole.Admin);

    expect(response?.status).toBe(404);
    const json = await response?.json();
    expect(json.error).toBe("Team not found");
    expect(teamsService.hasRole).not.toHaveBeenCalled();
  });

  it("answers 403 for a visible team when the role floor is unmet", async () => {
    vi.mocked(teamsService.existsInOrganization).mockResolvedValue(true);
    vi.mocked(teamsService.hasRole).mockResolvedValue(false);

    const response = await requireTeamRole("team-1", USER, TeamRole.Owner);

    expect(response?.status).toBe(403);
    const json = await response?.json();
    expect(json.error).toBe("Forbidden");
    expect(teamsService.existsInOrganization).toHaveBeenCalledTimes(2);
  });

  it("answers 404 when the team vanishes between the probe and the role gate", async () => {
    vi.mocked(teamsService.existsInOrganization)
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    vi.mocked(teamsService.hasRole).mockResolvedValue(false);

    const response = await requireTeamRole("team-1", USER, TeamRole.Owner);

    expect(response?.status).toBe(404);
    const json = await response?.json();
    expect(json.error).toBe("Team not found");
  });

  it("passes the requested role through rather than a fixed floor", async () => {
    vi.mocked(teamsService.existsInOrganization).mockResolvedValue(true);
    vi.mocked(teamsService.hasRole).mockResolvedValue(true);

    await requireTeamRole("team-9", USER, TeamRole.Owner);

    expect(teamsService.hasRole).toHaveBeenCalledWith(
      expect.objectContaining({ requiredRole: TeamRole.Owner })
    );
  });
});
