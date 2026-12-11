import {
  RELATED_SESSIONS_DISPLAY_CAP,
  type RelatedSessionsResult,
  supportsRelatedSessionsField,
} from "@repo/api/src/types/related-session";
import { agentSessionsService } from "@/app/agent-sessions/service";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { resolveArtifactIdentifier, uuidOrSlug } from "@/lib/identifier-utils";
import {
  badRequestResponse,
  errorResponse,
  notFoundResponse,
  successResponse,
} from "@/lib/route-utils";
import { artifactService } from "../../artifact-service";

export const GET = withAnyAuth<
  RelatedSessionsResult,
  "/artifacts/[id]/related-sessions"
>(async ({ user }, _request, params) => {
  try {
    const { id } = await params;
    const identifier = uuidOrSlug().safeParse(id);
    if (!identifier.success) {
      return badRequestResponse(
        "Artifact id must be a UUID or a slug (e.g. PRD-42)."
      );
    }
    const artifactId = await resolveArtifactIdentifier(
      identifier.data,
      user.organizationId
    );
    if (!artifactId) {
      return notFoundResponse("Artifact");
    }
    const artifact = await artifactService.findById(
      artifactId,
      user.organizationId
    );
    if (!artifact) {
      return notFoundResponse("Artifact");
    }
    if (!supportsRelatedSessionsField(artifact.type)) {
      return badRequestResponse(
        "Related Sessions is not available on Session artifacts."
      );
    }

    const result = await agentSessionsService.listRelatedSessions(
      user.organizationId,
      artifact.id,
      RELATED_SESSIONS_DISPLAY_CAP
    );
    return successResponse(result);
  } catch (error) {
    return errorResponse("Failed to fetch related sessions", error);
  }
});
