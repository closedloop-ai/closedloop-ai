import "server-only";

import { z } from "zod";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { repoBranchSchema } from "@/lib/repo-validator-helpers";
import { personRequestShape } from "../person-request";
import { vibeEnvironmentHandler } from "../respond";
import { finalizeVibeEnvironment } from "../service";

export const maxDuration = 300;

const finalizeRequestValidator = z.object({
  branch: repoBranchSchema,
  ...personRequestShape,
});

export const POST = withRequestCompleted(
  vibeEnvironmentHandler(
    {
      validator: finalizeRequestValidator,
      unexpectedFailureMessage:
        "Failed to finalize a vibe environment: the request failed before the seed was loaded; see the api-stage logs for this request",
    },
    (body) =>
      finalizeVibeEnvironment(body.branch, {
        personEmail: body.personEmail,
        ...(body.clerkOrgId === undefined
          ? {}
          : { clerkOrgId: body.clerkOrgId }),
      })
  )
);
