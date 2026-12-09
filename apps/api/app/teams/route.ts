import type { TeamWithCounts } from "@repo/api/src/types/teams";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withAuth } from "@/lib/auth/with-auth";
import {
  conflictResponse,
  errorResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import {
  TEAM_SLUG_CONFLICT_MESSAGE,
  teamsService,
  toTeamWithCounts,
} from "./service";
import { createTeamValidator } from "./validators";

export const GET = withAnyAuth<TeamWithCounts[], "/teams">(async ({ user }) => {
  try {
    const teams = await teamsService.findByOrganization(user.organizationId);
    return successResponse(teams.map(toTeamWithCounts));
  } catch (error) {
    return errorResponse("Failed to fetch teams", error);
  }
});

export const POST = withAuth<TeamWithCounts, "/teams">(
  async ({ user }, request) => {
    try {
      const { body, errorResponse: parseError } = await parseBody(
        request,
        createTeamValidator
      );

      if (parseError) {
        return parseError;
      }

      const created = await teamsService.createWithOwner(
        user.organizationId,
        user.id,
        body
      );

      if (!created.ok) {
        return conflictResponse(TEAM_SLUG_CONFLICT_MESSAGE);
      }

      const teamWithCounts = await teamsService.findById(
        created.value.id,
        user.organizationId
      );

      if (!teamWithCounts) {
        return errorResponse(
          "Team created but could not be retrieved",
          new Error("Team not found")
        );
      }

      return successResponse(toTeamWithCounts(teamWithCounts));
    } catch (error) {
      return errorResponse("Failed to create team", error);
    }
  }
);
