import type { CreateAgentComponentRevisionResponse } from "@repo/api/src/types/agent-component-revision";
import { createAgentComponentRevisionRequestSchema } from "@repo/api/src/types/agent-component-revision";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  errorResponse,
  notFoundResponse,
  parseBody,
  successResponse,
} from "@/lib/route-utils";
import { agentComponentsService } from "../../service";

export const POST = withAnyAuth<
  CreateAgentComponentRevisionResponse,
  "/agent-components/[slug]/versions"
>(
  async ({ user }, request, params) => {
    const { slug } = await params;
    const { body, errorResponse: parseError } = await parseBody(
      request,
      createAgentComponentRevisionRequestSchema
    );
    if (parseError) {
      return parseError;
    }
    try {
      const result = await agentComponentsService.createAuthoredRevision({
        organizationId: user.organizationId,
        userId: user.id,
        slug,
        content: body.content,
        forkedFromHash: body.forkedFromHash,
      });
      if (!result.ok) {
        return notFoundResponse("AgentComponentVersion");
      }
      return successResponse(result.value);
    } catch (error) {
      return errorResponse("Failed to save agent component revision", error);
    }
  },
  { requiredScopes: ["write"] }
);
