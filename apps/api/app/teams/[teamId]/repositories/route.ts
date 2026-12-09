import type { TeamRepository } from "@repo/api/src/types/teams";
import { TeamRole } from "@repo/api/src/types/teams";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { withAuth } from "@/lib/auth/with-auth";
import {
  badRequestResponse,
  conflictResponse,
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { requireTeamRole } from "../../require-team-role";
import { AddRepositoryError, teamsService } from "../../service";
import { addTeamRepositoryValidator } from "../../validators";

export const GET = withAnyAuth<
  TeamRepository[],
  "/teams/[teamId]/repositories"
>(async ({ user }, _, params) => {
  try {
    const { teamId } = await params;

    const exists = await teamsService.existsInOrganization(
      teamId,
      user.organizationId
    );
    if (!exists) {
      return notFoundResponse("Team");
    }

    const repositories = await teamsService.getRepositories(teamId);
    return successResponse(repositories);
  } catch (error) {
    return errorResponse("Failed to fetch team repositories", error);
  }
});

export const POST = withAuth<TeamRepository, "/teams/[teamId]/repositories">(
  async ({ user }, request, params) => {
    try {
      const { teamId } = await params;

      const authError = await requireTeamRole(teamId, user, TeamRole.Admin);
      if (authError) {
        return authError;
      }

      const { body, errorResponse: parseError } = await parseBody(
        request,
        addTeamRepositoryValidator
      );
      if (parseError) {
        return parseError;
      }

      const result = await teamsService.addRepository(
        teamId,
        user.organizationId,
        body
      );

      if (!result.ok) {
        if (result.error === AddRepositoryError.RepoNotAvailable) {
          return badRequestResponse(
            "Repository is not available for this organization"
          );
        }
        return conflictResponse("Repository is already added to this team");
      }

      return successResponse(result.value);
    } catch (error) {
      return errorResponse("Failed to add team repository", error);
    }
  }
);
